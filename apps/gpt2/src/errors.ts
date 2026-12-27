// The API's error shape, from the API itself: a second copy of it would be a
// bug if the two drifted apart (ADR-0035).
export {
  ApiError,
  errorHandler,
  notFound,
} from "../../api/src/middleware/errors.ts";
