import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { calendarDaysTable, dayImagesTable, db } from "@workspace/db";
import type { GeneratedImage } from "./generator";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Store a day's image and point the day at it, inside the caller's
 * transaction. One row per day (upsert), so retries never pile up images.
 */
export async function storeDayImage(
  tx: Tx,
  calendarId: string,
  dayNumber: number,
  image: GeneratedImage,
): Promise<string> {
  const imageKey = randomUUID();
  await tx
    .insert(dayImagesTable)
    .values({ calendarId, dayNumber, imageKey, ...image })
    .onConflictDoUpdate({
      target: [dayImagesTable.calendarId, dayImagesTable.dayNumber],
      set: { imageKey, ...image, createdAt: new Date() },
    });
  await tx
    .update(calendarDaysTable)
    .set({ imageKey })
    .where(
      and(
        eq(calendarDaysTable.calendarId, calendarId),
        eq(calendarDaysTable.dayNumber, dayNumber),
      ),
    );
  return imageKey;
}

/**
 * The image the day currently points at, or null. Matching on the key means a
 * stale row (the day was regenerated) is never served.
 */
export async function loadCurrentDayImage(
  calendarId: string,
  dayNumber: number,
): Promise<{ mimeType: string; dataBase64: string } | null> {
  const [row] = await db
    .select({
      mimeType: dayImagesTable.mimeType,
      dataBase64: dayImagesTable.dataBase64,
    })
    .from(dayImagesTable)
    .innerJoin(
      calendarDaysTable,
      and(
        eq(calendarDaysTable.calendarId, dayImagesTable.calendarId),
        eq(calendarDaysTable.dayNumber, dayImagesTable.dayNumber),
        eq(calendarDaysTable.imageKey, dayImagesTable.imageKey),
      ),
    )
    .where(
      and(
        eq(dayImagesTable.calendarId, calendarId),
        eq(dayImagesTable.dayNumber, dayNumber),
      ),
    );
  return row ?? null;
}
