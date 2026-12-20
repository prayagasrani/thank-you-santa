// API Gateway verifies the JWT. Only use claims supplied by its authorizer.
function withAuthenticatedUser(handler) {
  return async (request, context) => {
    const claims = request.requestContext?.authorizer?.jwt?.claims;
    if (claims?.token_use !== 'id' || typeof claims.sub !== 'string' || !claims.sub.trim()) {
      return {
        statusCode: 401,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Please sign in.' } }),
      };
    }
    return handler(request, claims, context);
  };
}

module.exports = { withAuthenticatedUser };
