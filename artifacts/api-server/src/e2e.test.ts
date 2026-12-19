/**
 * End-to-end API test: the real Express app, routes, sessions and SQL, run
 * against an in-memory Postgres (PGlite) so it never touches a real database.
 * The AI and moderation providers are replaced with fakes; everything between
 * the HTTP request and the database is the production code path.
 *
 * Covers: sign-in gate, the one-calendar limit, server-side AI generation of
 * all 24 days (including a failed day and the retry), moderation blocks,
 * publishing, the public share link (locked days never leak), immutability
 * after publish, owner isolation and delete.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const SESSION_SECRET = "e2e-test-session-secret";
const BLOCKED_TOPIC = "forbidden-test-topic";

type Json = Record<string, any>;

let pglite: PGlite;
let socketServer: PGLiteSocketServer;
let httpServer: Server;
let baseUrl: string;
let closePool: () => Promise<void>;
let setGenerationClient: (client: any) => void;
let waitForGeneration: (calendarId: string) => Promise<void>;
const aiPrompts: string[] = [];

/** Fake of Replit's OpenAI integration: answers in the generator's JSON shape. */
const fakeAi = {
  chat: {
    completions: {
      async create(params: { messages: { role: string; content: string }[] }) {
        const prompt = params.messages.map((m) => m.content).join("\n");
        aiPrompts.push(prompt);
        const day = Number(/Day to generate: Day (\d+)/.exec(prompt)?.[1]);
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: `Generated title for day ${day}`,
                  body: `Generated body for day ${day}.`,
                  content: {
                    steps: [`Step one for day ${day}`, "Step two"],
                    completionCue: `Done with day ${day}`,
                  },
                }),
              },
            },
          ],
        };
      },
    },
  },
};

/** Like fakeAi, but always fails one day, as a provider outage would. */
function failingDayAi(failDay: number) {
  return {
    chat: {
      completions: {
        async create(params: { messages: { role: string; content: string }[] }) {
          const prompt = params.messages.map((m) => m.content).join("\n");
          if (prompt.includes(`Day to generate: Day ${failDay} of`)) {
            throw new Error("simulated AI outage");
          }
          return fakeAi.chat.completions.create(params);
        },
      },
    },
  };
}

async function applySchema(db: PGlite) {
  const { generateDrizzleJson, generateMigration } = await import(
    "drizzle-kit/api"
  );
  const schema = await import("@workspace/db/schema");
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema as Record<string, unknown>),
  );
  for (const statement of statements) await db.exec(statement);
}

/** A signed-in session, made the way express-session would store it. */
async function signIn(userId: string): Promise<string> {
  await pglite.query(
    `insert into users (id, display_name, email) values ($1, $2, $3)`,
    [userId, "Test User", `${userId}@example.com`],
  );
  const sid = randomUUID();
  const expires = new Date(Date.now() + 60 * 60 * 1000);
  await pglite.query(
    `insert into sessions (sid, sess, expire) values ($1, $2, $3)`,
    [
      sid,
      JSON.stringify({
        cookie: {
          originalMaxAge: 3_600_000,
          expires: expires.toISOString(),
          httpOnly: true,
          path: "/",
          sameSite: "lax",
        },
        userId,
      }),
      expires,
    ],
  );
  const signature = createHmac("sha256", SESSION_SECRET)
    .update(sid)
    .digest("base64")
    .replace(/=+$/, "");
  return `dbd.sid=${encodeURIComponent(`s:${sid}.${signature}`)}`;
}

async function api(
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; body: Json; text: string }> {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, text };
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

const newCalendar = {
  title: "Sketching every day",
  goal: "Get comfortable drawing with a pencil",
  type: "challenge",
  typeDetail: "Pencil and paper only",
  dailyMinutes: 10,
  progressiveDifficulty: true,
  theme: { name: "Pine & paper" },
};

before(async () => {
  pglite = await PGlite.create();
  await applySchema(pglite);
  socketServer = new PGLiteSocketServer({
    db: pglite,
    host: "127.0.0.1",
    port: 0,
    maxConnections: 10,
  });
  await socketServer.start();

  process.env["DATABASE_URL"] =
    `postgresql://postgres:postgres@${socketServer.getServerConn()}/postgres?sslmode=disable`;
  process.env["SESSION_SECRET"] = SESSION_SECRET;
  process.env["LOG_LEVEL"] = "silent";
  delete process.env["AI_INTEGRATIONS_OPENAI_BASE_URL"];
  delete process.env["AI_INTEGRATIONS_OPENAI_API_KEY"];

  // Import only after the env is set: the db and session modules read it on load.
  const { default: app } = await import("./app.ts");
  const { pool } = await import("@workspace/db");
  const generator = await import("./lib/generator.ts");
  const moderation = await import("./lib/moderation.ts");
  const calendarGeneration = await import("./lib/calendarGeneration.ts");

  closePool = () => pool.end();
  setGenerationClient = generator.setGenerationClientForTests;
  setGenerationClient(fakeAi);
  waitForGeneration = calendarGeneration.waitForCalendarGeneration;
  calendarGeneration.setGenerationRetryDelayForTests(0);
  moderation.setModerationEvaluatorForTests(async (text) => ({
    nsfw: 0,
    inappropriateLanguage: 0,
    dangerous: text.includes(BLOCKED_TOPIC) ? 0.99 : 0,
  }));

  httpServer = await new Promise<Server>((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer?.close(resolve));
  await closePool?.();
  await socketServer?.stop();
  await pglite?.close();
});

describe("end to end: create, generate with AI, publish, share", () => {
  let owner: string;
  let calendarId: string;
  let shareToken: string;

  it("requires sign-in for account routes", async () => {
    assert.equal((await api("GET", "/healthz")).status, 200);
    assert.equal((await api("GET", "/me")).status, 401);
    assert.equal((await api("GET", "/calendars")).status, 401);
    assert.equal(
      (await api("POST", "/calendars", { body: newCalendar })).status,
      401,
    );
  });

  it("lets a signed-in user create one calendar at a time", async () => {
    owner = await signIn("e2e-owner");
    const me = await api("GET", "/me", { cookie: owner });
    assert.equal(me.status, 200);
    assert.equal(me.body.canCreateCalendar, true);

    // Day 7 fails on every try, so this run ends with one empty day.
    setGenerationClient(failingDayAi(7));
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: newCalendar,
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.status, "draft");
    assert.equal(res.body.generationStatus, "generating");
    assert.equal(res.body.days.length, 24);
    assert.equal(res.body.shareToken, null);
    calendarId = res.body.id;

    const second = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, title: `${newCalendar.title} 2` },
    });
    assert.equal(second.status, 403, second.text);

    const list = await api("GET", "/calendars", { cookie: owner });
    assert.equal(list.body.length, 1);
    const after = await api("GET", "/me", { cookie: owner });
    assert.equal(after.body.canCreateCalendar, false);
    assert.equal(after.body.createBlockedReason, "free_calendar_limit");

    await waitForGeneration(calendarId);
    setGenerationClient(fakeAi);
  });

  it("generates the days on the server and reports days it could not write", async () => {
    const detail = await api("GET", `/calendars/${calendarId}`, {
      cookie: owner,
    });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.generationStatus, "failed");
    assert.match(detail.body.generationError, /Days not written: 7\./);
    for (const day of detail.body.days) {
      if (day.dayNumber === 7) assert.equal(day.title, null);
      else assert.equal(day.title, `Generated title for day ${day.dayNumber}`);
    }
  });

  it("refuses to publish until every day has content", async () => {
    const res = await api("POST", `/calendars/${calendarId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "incomplete_days");
  });

  it("blocks unsafe generation instructions before calling the AI", async () => {
    const before = aiPrompts.length;
    const res = await api("POST", `/calendars/${calendarId}/days/1/generate`, {
      cookie: owner,
      body: { instructions: `Teach ${BLOCKED_TOPIC}` },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error, "content_blocked");
    assert.equal(aiPrompts.length, before);
  });

  it("explains when Replit's AI integration is not set up", async () => {
    setGenerationClient(null);
    try {
      const res = await api("POST", `/calendars/${calendarId}/days/1/generate`, {
        cookie: owner,
        body: {},
      });
      assert.equal(res.status, 503);
      assert.equal(res.body.error, "generation_failed");
      assert.match(res.body.message, /Replit's OpenAI AI Integration/);
    } finally {
      setGenerationClient(fakeAi);
    }
  });

  it("finishes the remaining days on the server when asked", async () => {
    const res = await api("POST", `/calendars/${calendarId}/generate`, {
      cookie: owner,
    });
    assert.equal(res.status, 202, res.text);
    assert.equal(res.body.generationStatus, "generating");
    assert.equal(res.body.generationError, null);
    await waitForGeneration(calendarId);

    const detail = await api("GET", `/calendars/${calendarId}`, {
      cookie: owner,
    });
    assert.equal(detail.body.generationStatus, "complete");
    assert.equal(detail.body.generationError, null);
    for (const day of detail.body.days) {
      assert.equal(day.title, `Generated title for day ${day.dayNumber}`);
      assert.deepEqual(day.content.steps, [
        `Step one for day ${day.dayNumber}`,
        "Step two",
      ]);
    }

    // The prompt carries the creator's choices and the other days.
    const day7 = [...aiPrompts].reverse().find((p) => p.includes("Day to generate: Day 7 of"))!;
    assert.match(day7, /Goal: Get comfortable drawing with a pencil/);
    assert.match(day7, /Calendar type: challenge/);
    assert.match(day7, /Target time: 10 minutes/);
    assert.match(day7, /Day 6: Generated title for day 6/);
    const day24 = aiPrompts.find((p) => p.includes("Day to generate: Day 24 of"))!;
    assert.match(day24, /more involved, rewarding advanced step/);
  });

  it("regenerates a single day with extra guidance", async () => {
    const res = await api("POST", `/calendars/${calendarId}/days/5/generate`, {
      cookie: owner,
      body: { instructions: "Use only circles" },
    });
    assert.equal(res.status, 200, res.text);
    const day5 = aiPrompts[aiPrompts.length - 1];
    assert.match(day5, /Day to generate: Day 5 of/);
    assert.match(day5, /Extra guidance for this day: Use only circles/);
  });

  it("publishes and issues a share link", async () => {
    const res = await api("POST", `/calendars/${calendarId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.status, "published");
    assert.equal(res.body.unlockedDays, 1);
    assert.match(res.body.shareToken, /^[A-Za-z0-9_-]{32}$/);
    shareToken = res.body.shareToken;
  });

  it("shows the shared calendar to anyone, without leaking locked days", async () => {
    const res = await api("GET", `/shared/${shareToken}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.title, "Sketching every day");
    assert.equal(res.body.unlockedDays, 1);
    assert.equal(res.body.days.length, 24);

    const [day1, day2] = res.body.days;
    assert.equal(day1.state, "open");
    assert.equal(day1.title, "Generated title for day 1");
    assert.equal(day1.content.completionCue, "Done with day 1");
    assert.equal(day2.state, "locked");
    assert.equal(day2.title, null);
    assert.equal(day2.content, null);
    for (let day = 2; day <= 24; day++) {
      assert.ok(!res.text.includes(`for day ${day}`), `day ${day} leaked`);
    }
    // No owner-only fields on the public view.
    assert.equal(res.body.id, undefined);
    assert.equal(res.body.shareToken, undefined);
  });

  it("shows the same shared calendar to another signed-in user", async () => {
    const other = await signIn("e2e-other");
    const shared = await api("GET", `/shared/${shareToken}`, { cookie: other });
    assert.equal(shared.status, 200);
    assert.equal(shared.body.days[0].title, "Generated title for day 1");
    // ...but they cannot open or change it as an owner.
    const owned = await api("GET", `/calendars/${calendarId}`, {
      cookie: other,
    });
    assert.equal(owned.status, 404);
    const del = await api("DELETE", `/calendars/${calendarId}`, {
      cookie: other,
    });
    assert.equal(del.status, 404);
  });

  it("keeps a published calendar immutable", async () => {
    const patch = await api("PATCH", `/calendars/${calendarId}`, {
      cookie: owner,
      body: { title: "Changed" },
    });
    assert.equal(patch.status, 409);
    const regen = await api(
      "POST",
      `/calendars/${calendarId}/days/1/generate`,
      { cookie: owner, body: {} },
    );
    assert.equal(regen.status, 409);
    const regenAll = await api("POST", `/calendars/${calendarId}/generate`, {
      cookie: owner,
    });
    assert.equal(regenAll.status, 409);
    const again = await api("POST", `/calendars/${calendarId}/publish`, {
      cookie: owner,
      body: { startDate: todayUtc(), timeZone: "UTC" },
    });
    assert.equal(again.status, 409);
  });

  it("revokes the share link when the calendar is deleted", async () => {
    const del = await api("DELETE", `/calendars/${calendarId}`, {
      cookie: owner,
    });
    assert.equal(del.status, 204);
    assert.equal((await api("GET", `/shared/${shareToken}`)).status, 404);
    assert.equal(
      (await api("GET", `/calendars/${calendarId}`, { cookie: owner })).status,
      404,
    );
  });

  it("deletes a calendar while it is still generating", async () => {
    // Hold every AI call until after the delete.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    setGenerationClient({
      chat: {
        completions: {
          async create(params: { messages: { role: string; content: string }[] }) {
            await gate;
            return fakeAi.chat.completions.create(params);
          },
        },
      },
    });
    try {
      const res = await api("POST", "/calendars", {
        cookie: owner,
        body: { ...newCalendar, title: "Deleted mid-generation" },
      });
      assert.equal(res.status, 201, res.text);
      assert.equal(res.body.generationStatus, "generating");
      const id = res.body.id;

      const del = await api("DELETE", `/calendars/${id}`, { cookie: owner });
      assert.equal(del.status, 204);
      release();
      await waitForGeneration(id);

      assert.equal(
        (await api("GET", `/calendars/${id}`, { cookie: owner })).status,
        404,
      );
      const written = await pglite.query<{ n: number }>(
        `select count(*)::int as n from calendar_days where calendar_id = $1 and title is not null`,
        [id],
      );
      assert.equal(written.rows[0].n, 0);
    } finally {
      release();
      setGenerationClient(fakeAi);
    }
  });

  it("allows a new calendar after deleting, and opens every day once the start date is 24+ days ago", async () => {
    const res = await api("POST", "/calendars", {
      cookie: owner,
      body: { ...newCalendar, title: "Started long ago" },
    });
    assert.equal(res.status, 201, res.text);
    const id = res.body.id;
    await waitForGeneration(id);
    const patch = await api("PATCH", `/calendars/${id}`, {
      cookie: owner,
      body: {
        days: Array.from({ length: 24 }, (_, i) => ({
          dayNumber: i + 1,
          title: `Hand-written day ${i + 1}`,
          body: "Written by hand.",
        })),
      },
    });
    assert.equal(patch.status, 200, patch.text);
    const longAgo = new Date(Date.now() - 40 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const published = await api("POST", `/calendars/${id}/publish`, {
      cookie: owner,
      body: { startDate: longAgo, timeZone: "America/New_York" },
    });
    assert.equal(published.status, 200, published.text);

    const shared = await api("GET", `/shared/${published.body.shareToken}`);
    assert.equal(shared.body.unlockedDays, 24);
    assert.ok(shared.body.days.every((d: Json) => d.state === "open"));
    assert.equal(shared.body.days[23].title, "Hand-written day 24");
  });

  it("returns 404 for an unknown share link", async () => {
    assert.equal((await api("GET", "/shared/not-a-real-token")).status, 404);
  });
});
