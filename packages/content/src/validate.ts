import { content } from "./index";
import { ContentSchema, type Content } from "./schema";

/**
 * The content, parsed: importing this throws on a bad record. The server-only
 * root layout imports it, so bad data fails `next build`, and Zod stays out of
 * the browser. Never import it in code that ships there.
 */
export const validContent: Content = ContentSchema.parse(content);
