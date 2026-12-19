import { and, eq } from "drizzle-orm";
import { calendarDaysTable, dayImagesTable, db } from "@workspace/db";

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
