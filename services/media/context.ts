import { isScopedBusinessIdentity } from "../../../../lib/scoped-business-identity.ts";
import { protocolBusinessSession, type ProtocolBusinessContext } from "../../../../lib/protocol-business-session.ts";

export interface MediaBusinessContext extends ProtocolBusinessContext {
  readonly adapter?: string;
  readonly self_id?: number | string;
  readonly user_id?: number | string;
  readonly group_id?: number | string;
  readonly message_id?: number | string;
  readonly message_type?: string;
  readonly groupActivitySignal?: AbortSignal;
}

/** Public selections are local to an actual sender and conversation; no QQ identity is fabricated. */
export function mediaSessionKey(context: MediaBusinessContext): string {
  const session = protocolBusinessSession(context);
  if (context.profileOwner !== undefined && !context.protocolMessage) throw new DOMException("protocol-business-session-invalid", "AbortError");
  if (context.protocolMessage) {
    if (!session) throw new DOMException("protocol-business-session-invalid", "AbortError");
    return session.key;
  }
  return [context.adapter ?? "onebot", context.self_id, context.message_type, context.group_id, context.user_id].join(":");
}
export function mediaMessageKey(context: MediaBusinessContext): string | undefined {
  const session = protocolBusinessSession(context);
  if (context.protocolMessage) return session ? JSON.stringify([session.key, session.messageId]) : undefined;
  if (context.message_id === undefined) return;
  return JSON.stringify([context.adapter ?? "onebot", context.self_id, context.message_type,
    context.message_type === "group" ? context.group_id : context.user_id, context.message_id]);
}
export function mediaBusinessConnection(context: MediaBusinessContext): AbortSignal | undefined {
  if (context.profileOwner !== undefined && !context.protocolMessage) return AbortSignal.abort(new DOMException("protocol-business-session-invalid", "AbortError"));
  const session = protocolBusinessSession(context);
  if (context.protocolMessage) return session?.signal ?? AbortSignal.abort(new DOMException("protocol-business-session-invalid", "AbortError"));
  return context.message_type === "group" ? context.groupActivitySignal : context.privateCredentialSignal;
}
export function mediaBusinessSignal(context: MediaBusinessContext, lifecycle?: AbortSignal): AbortSignal {
  const session = protocolBusinessSession(context);
  if ((context.protocolMessage || context.profileOwner !== undefined) && !session) return AbortSignal.abort(new DOMException("protocol-business-session-invalid", "AbortError"));
  const connection = context.message_type === "group" ? context.groupActivitySignal : context.privateCredentialSignal;
  return AbortSignal.any([...(lifecycle ? [lifecycle] : []), ...(connection ? [connection] : []), ...(session ? [session.signal] : [])]);
}

export function mediaMaintenanceAuthorized(context: MediaBusinessContext & { readonly isDelegated?: boolean; readonly canManagePackages?: true }): boolean {
  if (context.isDelegated) return false;
  if (!context.protocolMessage) return context.profileOwner === undefined && context.canManagePackages === true;
  const cap = context.profileOwner;
  return !!cap && isScopedBusinessIdentity(cap) && cap.current() && cap.allows("host-maintenance") && !!protocolBusinessSession(context);
}

/** Reference data comes only from the current protocol hook and the actual quoted conversation/message. */
export async function mediaProtocolQuote(context: MediaBusinessContext & {
  readonly reply_id?: string | number; readonly isDelegated?: boolean;
  readonly protocolQuote?: import("../../../../lib/messages.ts").MessageEvent["protocolQuote"];
}, signal: AbortSignal) {
  const session = protocolBusinessSession(context), reference = context.protocolMessage?.replyTo;
  if (!session || context.isDelegated || !reference || String(context.reply_id) !== reference || !context.protocolQuote) return;
  await session.verify(); signal.throwIfAborted();
  const quoted = await context.protocolQuote(signal).catch(() => undefined);
  await session.verify(); signal.throwIfAborted();
  if (!quoted || quoted.messageId !== reference || quoted.conversationKey !== session.conversationKey || !quoted.actor || !Array.isArray(quoted.message)) return;
  return quoted;
}
