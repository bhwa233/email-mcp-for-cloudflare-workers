export interface AccessEnv {
	ACCESS_LOCAL_DEV: string;
}

export function isLocalDevelopment(request: Request, env: AccessEnv): boolean {
	if (env.ACCESS_LOCAL_DEV !== "true") return false;
	const hostname = new URL(request.url).hostname;
	return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export async function accessRejection(
	request: Request,
	env: AccessEnv,
	verify: (token: string) => Promise<unknown>,
): Promise<Response | undefined> {
	if (isLocalDevelopment(request, env)) return undefined;

	const token = request.headers.get("Cf-Access-Jwt-Assertion");
	if (!token)
		return new Response("Unauthorized: missing Cloudflare Access assertion", {
			status: 401,
		});

	try {
		await verify(token);
		return undefined;
	} catch {
		return new Response("Forbidden: invalid Cloudflare Access assertion", {
			status: 403,
		});
	}
}

interface MachineEnv {
	DOT_MCP_CLIENT_ID?: string;
	DOT_MCP_AUD?: string;
	MCP_ALLOW_WRITES?: string;
}

export function isMailEndpoint(request: Request): boolean {
	const url = new URL(request.url);
	return url.origin === "https://email-mcp.bhwa233.com" && url.pathname === "/mcp";
}

// Only call with claims verified against the Access issuer and application audience.
export function checkIdentity(request: Request, env: MachineEnv, claims: Record<string, unknown>) {
	const client = claims.service_token_id ?? claims.common_name;
	if (client !== undefined || !claims.sub) {
		if (
			!isMailEndpoint(request) ||
			env.MCP_ALLOW_WRITES !== "false" ||
			!env.DOT_MCP_CLIENT_ID ||
			client !== env.DOT_MCP_CLIENT_ID ||
			!env.DOT_MCP_AUD ||
			![claims.aud].flat().includes(env.DOT_MCP_AUD) ||
			claims.sub !== "" ||
			claims.email !== undefined
		)
			throw new Error("Unauthorized service identity");
		return;
	}
	if (typeof claims.email !== "string" || typeof claims.sub !== "string")
		throw new Error("Cloudflare Access token is missing identity claims");
}
