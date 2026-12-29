import { hasSigningConfig } from "./transfers.ts";
import type { MailEnv } from "./mail/types.ts";
type ExportEnv = Partial<
	Pick<
		MailEnv,
		| "MCP_ALLOW_WRITES"
		| "BROWSER"
		| "EMAIL_EXPORTS"
		| "R2_ACCOUNT_ID"
		| "R2_ACCESS_KEY_ID"
		| "R2_SECRET_ACCESS_KEY"
	>
>;
export function mcpExportPolicy(env: ExportEnv) {
	const allowWrites = env.MCP_ALLOW_WRITES === "true";
	return {
		transfer: allowWrites && hasSigningConfig(env),
		pdf: allowWrites && Boolean(env.BROWSER),
	};
}
export function authorizeAttachmentDelivery(env: ExportEnv, delivery: unknown) {
	if (delivery === "base64") return;
	if (delivery !== "transfer" || !mcpExportPolicy(env).transfer)
		throw new Error("Only base64 attachment delivery is authorized.");
}
export function authorizePdfExport(env: ExportEnv, delivery: unknown, loadRemoteImages: unknown) {
	if (!mcpExportPolicy(env).pdf) throw new Error("PDF export is not authorized.");
	if (loadRemoteImages !== false && loadRemoteImages !== undefined)
		throw new Error("External email resources are disabled.");
	authorizeAttachmentDelivery(env, delivery);
}

// Check the current Worker mode before routing to an MCP session. A stale
// session created while writable cannot reintroduce a forbidden tool.
const readOnlyTools = new Set([
	"email_list_accounts",
	"email_test_connection",
	"email_list_folders",
	"email_get_mailbox_status",
	"email_get_all_account_mailbox_statuses",
	"email_search_messages",
	"email_search_all_accounts",
	"email_list_all_inbox_messages",
	"email_get_message",
	"email_get_message_thread",
	"email_get_message_attachment",
]);
export async function rejectReadOnlyMcpRequest(
	request: Request,
	env: ExportEnv,
): Promise<Response | undefined> {
	if (env.MCP_ALLOW_WRITES === "true" || request.method !== "POST") return;
	let payload: any;
	try {
		payload = await request.clone().json();
	} catch {
		return new Response("Invalid MCP request", { status: 400 });
	}
	const messages = Array.isArray(payload) ? payload : [payload];
	for (const message of messages) {
		if (message?.method !== "tools/call") continue;
		const name = message.params?.name;
		const delivery = message.params?.arguments?.delivery;
		if (
			!readOnlyTools.has(name) ||
			(name === "email_get_message_attachment" &&
				delivery !== undefined &&
				delivery !== "base64")
		)
			return new Response("Forbidden: read-only MCP session", { status: 403 });
	}
}
