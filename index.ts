/** Where Vercel looks for the server. Anywhere else, `npm start` runs server/main.ts directly. */
import "fastify"; // Vercel recognises the file by this.
import "./server/main.ts";
