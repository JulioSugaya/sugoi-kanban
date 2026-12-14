import { google, type calendar_v3, type tasks_v1 } from "googleapis";

export interface GoogleClients {
  tasks: tasks_v1.Tasks;
  calendar: calendar_v3.Calendar;
}

/** Thrown when Google rejects a refresh token (revoked/expired). Callers map it to markNeedsReconnect. */
export class InvalidGrantError extends Error {
  constructor(message = "invalid_grant") {
    super(message);
    this.name = "InvalidGrantError";
  }
}

export function createGoogleClients(
  refreshToken: string,
  oauth: { clientId: string; clientSecret: string },
): GoogleClients {
  const auth = new google.auth.OAuth2(oauth.clientId, oauth.clientSecret);
  auth.setCredentials({ refresh_token: refreshToken });
  return {
    tasks: google.tasks({ version: "v1", auth }),
    calendar: google.calendar({ version: "v3", auth }),
  };
}

function isInvalidGrant(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as {
    message?: unknown;
    code?: unknown;
    response?: { data?: { error?: unknown } };
  };
  return (
    e.message === "invalid_grant" ||
    e.code === "invalid_grant" ||
    e.response?.data?.error === "invalid_grant"
  );
}

/** Runs fn against the clients, mapping an invalid_grant failure to InvalidGrantError. */
export async function withGoogle<T>(
  clients: GoogleClients,
  fn: (clients: GoogleClients) => Promise<T>,
): Promise<T> {
  try {
    return await fn(clients);
  } catch (err) {
    if (isInvalidGrant(err)) throw new InvalidGrantError();
    throw err;
  }
}
