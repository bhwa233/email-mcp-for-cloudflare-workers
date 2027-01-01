import assert from "node:assert/strict";
import test from "node:test";
import {
	mcpExportPolicy,
	authorizeAttachmentDelivery,
	authorizePdfExport,
	rejectReadOnlyMcpRequest,
} from "../src/export-policy.ts";
import { checkIdentity } from "../src/access.ts";
const bindings = {
	EMAIL_EXPORTS: {
		put() {
			throw new Error("must not write");
		},
	},
	BROWSER: {
		quickAction() {
			throw new Error("must not render");
		},
	},
	R2_ACCOUNT_ID: "a".repeat(32),
	R2_ACCESS_KEY_ID: "test-key",
	R2_SECRET_ACCESS_KEY: "test-secret",
};
test("read-only sessions deny file creation and PDF even with optional bindings", () => {
	const env = {
		...bindings,
		MCP_ALLOW_WRITES: "false",
		DOT_MCP_CLIENT_ID: "test.access",
		DOT_MCP_AUD: "test",
	};
	checkIdentity(new Request("https://email-mcp.bhwa233.com/mcp"), env, {
		sub: "",
		common_name: "test.access",
		aud: ["test"],
	});
	for (const writes of ["false", undefined, "TRUE", "1"]) {
		const current = { ...env, MCP_ALLOW_WRITES: writes };
		assert.deepEqual(mcpExportPolicy(current), { transfer: false, pdf: false });
		assert.doesNotThrow(() => authorizeAttachmentDelivery(current, "base64"));
		assert.throws(() => authorizeAttachmentDelivery(current, "transfer"), /authorized/);
		assert.throws(() => authorizePdfExport(current, "base64", false), /authorized/);
	}
	const owner = { ...bindings, MCP_ALLOW_WRITES: "true" };
	assert.deepEqual(mcpExportPolicy(owner), { transfer: true, pdf: true });
	assert.deepEqual(mcpExportPolicy({ MCP_ALLOW_WRITES: "true" }), {
		transfer: false,
		pdf: false,
	});
	assert.throws(() => authorizePdfExport(owner, "base64", true), /External email resources/);
	assert.throws(
		() =>
			authorizeAttachmentDelivery({ ...owner, R2_SECRET_ACCESS_KEY: undefined }, "transfer"),
		/authorized/,
	);
	assert.throws(() =>
		checkIdentity(
			new Request("https://email-mcp.bhwa233.com/mcp"),
			{ ...env, MCP_ALLOW_WRITES: "true" },
			{ sub: "", common_name: "test.access", aud: ["test"] },
		),
	);
});
test("gateway blocks stale writable session tool calls before worker dispatch", async () => {
	const make = (payload: any) =>
		new Request("https://email-mcp.bhwa233.com/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", "mcp-session-id": "stale-test" },
			body: JSON.stringify(payload),
		});
	const call = (name: string, args: object = {}) => ({
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name, arguments: args },
	});
	const readonly = { MCP_ALLOW_WRITES: "false" };
	for (const payload of [
		call("email_export_message_pdf"),
		call("email_get_message_attachment", { delivery: "transfer" }),
		call("email_send_draft"),
		[call("email_get_message"), call("email_export_message_pdf")],
	]) {
		assert.equal((await rejectReadOnlyMcpRequest(make(payload), readonly))?.status, 403);
	}
	const read = make(call("email_get_message_attachment", { uid: 1, attachmentIndex: 0 }));
	assert.equal(await rejectReadOnlyMcpRequest(read, readonly), undefined);
	assert.equal((await read.json()).params.name, "email_get_message_attachment");
	assert.equal(
		await rejectReadOnlyMcpRequest(
			make({ jsonrpc: "2.0", method: "tools/list", id: 2 }),
			readonly,
		),
		undefined,
	);
	assert.equal(
		await rejectReadOnlyMcpRequest(make(call("email_export_message_pdf")), {
			MCP_ALLOW_WRITES: "true",
		}),
		undefined,
	);
});
