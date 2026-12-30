import { isRecord, type ApolloHttpTransport } from "./http.js";
import type { OkResponse } from "./types.js";

function positiveInt(value: number, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(label + " must be a positive integer.");
  }
  return value;
}

/** POST /notifications/status — mark a single notification read or unread. */
export async function setNotificationRead(
  t: ApolloHttpTransport,
  id: number,
  read: boolean,
): Promise<OkResponse> {
  const notifId = positiveInt(id, "Notification id");
  if (typeof read !== "boolean") throw new Error("read must be a boolean.");
  const res = await t.request<unknown>({
    method: "POST",
    path: "/notifications/status",
    body: { id: notifId, read },
  });
  if (!isRecord(res.data)) throw new Error("POST /notifications/status returned an invalid payload.");
  return res.data as OkResponse;
}

/** POST /notifications/opened — record that a notification was opened. */
export async function markNotificationOpened(
  t: ApolloHttpTransport,
  id: number,
): Promise<OkResponse> {
  const notifId = positiveInt(id, "Notification id");
  const res = await t.request<unknown>({
    method: "POST",
    path: "/notifications/opened",
    body: { id: notifId },
  });
  if (!isRecord(res.data)) throw new Error("POST /notifications/opened returned an invalid payload.");
  return res.data as OkResponse;
}

/** POST /notifications/clear — clear notifications through the given notification id. */
export async function clearNotifications(
  t: ApolloHttpTransport,
  through: number,
): Promise<OkResponse> {
  const maxId = positiveInt(through, "through");
  const res = await t.request<unknown>({
    method: "POST",
    path: "/notifications/clear",
    body: { through: maxId },
  });
  if (!isRecord(res.data)) throw new Error("POST /notifications/clear returned an invalid payload.");
  return res.data as OkResponse;
}
