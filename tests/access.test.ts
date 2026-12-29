import assert from "node:assert/strict";
import test from "node:test";
import {
	accessRejection,
	checkIdentity,
	isLocalDevelopment,
	type AccessEnv,
} from "../src/access.ts";

function env(values: Partial<AccessEnv> = {}): AccessEnv {
	return {
		ACCESS_LOCAL_DEV: "false",
		...values,
	};
}

test("local development bypass is restricted to exact loopback hostnames", () => {
	const localEnv = env({ ACCESS_LOCAL_DEV: "true" });

	assert.equal(isLocalDevelopment(new Request("http://localhost:8787/"), localEnv), true);
	assert.equal(isLocalDevelopment(new Request("http://127.0.0.1:8787/"), localEnv), true);
	assert.equal(isLocalDevelopment(new Request("http://[::1]:8787/"), localEnv), true);
	assert.equal(isLocalDevelopment(new Request("http://localhost.:8787/"), localEnv), false);
	assert.equal(isLocalDevelopment(new Request("http://127.0.0.2:8787/"), localEnv), false);
	assert.equal(
		isLocalDevelopment(
			new Request("http://localhost:8787/"),
			env({ ACCESS_LOCAL_DEV: "TRUE" }),
		),
		false,
	);
	assert.equal(
		isLocalDevelopment(
			new Request("http://localhost:8787/"),
			env({ ACCESS_LOCAL_DEV: "false" }),
		),
		false,
	);
});

test("requests without a Cloudflare Access assertion are rejected", async () => {
	const response = await accessRejection(
		new Request("https://worker.example/mcp"),
		env(),
		async () => {},
	);

	assert.equal(response?.status, 401);
	assert.equal(await response?.text(), "Unauthorized: missing Cloudflare Access assertion");
});

test("invalid Access assertions are rejected and valid assertions continue", async () => {
	const rejected = await accessRejection(
		new Request("https://worker.example/mcp", {
			headers: { "Cf-Access-Jwt-Assertion": "not-a-jwt" },
		}),
		env(),
		async () => {
			throw new Error("invalid");
		},
	);

	assert.equal(rejected?.status, 403);
	assert.equal(await rejected?.text(), "Forbidden: invalid Cloudflare Access assertion");

	const accepted = await accessRejection(
		new Request("https://worker.example/mcp", {
			headers: { "Cf-Access-Jwt-Assertion": "valid-jwt" },
		}),
		env(),
		async () => {},
	);
	assert.equal(accepted, undefined);
});

test("service identity requires exact endpoint, audience, client and read-only mode", () => {
	const url = "https://email-mcp.bhwa233.com/mcp";
	const settings = {
		DOT_MCP_CLIENT_ID: "test.access",
		DOT_MCP_AUD: "dot",
		MCP_ALLOW_WRITES: "false",
	};
	const claims = { sub: "", common_name: "test.access", aud: ["dot"] };
	const request = new Request(url);
	checkIdentity(request, settings, claims);
	checkIdentity(new Request(url + "/admin"), settings, {
		sub: "owner",
		email: "owner@example.org",
	});
	for (const target of [
		url + "/",
		url + "/admin",
		url.replace("/mcp", "/"),
		url.replace("email-mcp.", "other."),
	])
		assert.throws(() => checkIdentity(new Request(target), settings, claims));
	for (const change of [
		{ aud: ["other"] },
		{ common_name: "other" },
		{ sub: "user" },
		{ email: "user@example.org" },
	])
		assert.throws(() => checkIdentity(request, settings, { ...claims, ...change }));
	for (const change of [
		{ MCP_ALLOW_WRITES: "true" },
		{ MCP_ALLOW_WRITES: undefined },
		{ DOT_MCP_CLIENT_ID: "" },
	])
		assert.throws(() => checkIdentity(request, { ...settings, ...change }, claims));
});
