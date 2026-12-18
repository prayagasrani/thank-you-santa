// One error type for both the mock and the real backend, so screens can check `error.code`.
export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Codes the backend (P3) should return too:
// NOT_SIGNED_IN, FORBIDDEN, ALREADY_TAKEN, ALREADY_HAS_GIFT, FLAT_LIMIT,
// OVER_BUDGET, NOT_FOUND, INVALID, BAD_STATE
