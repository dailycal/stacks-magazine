import { readFile } from "node:fs/promises";
import path from "node:path";
import type { APIRoute } from "astro";

// The files pdf.js loads by itself (see src/scripts/reader.ts), straight from
// its package: its worker, and the WebAssembly decoders for the few images in
// our PDFs that need them.
const FILES: Record<string, string> = {
	"pdf.worker.min.mjs": "legacy/build",
	"jbig2.wasm": "wasm",
	"openjpeg.wasm": "wasm",
	"qcms_bg.wasm": "wasm",
};

export function getStaticPaths() {
	return Object.keys(FILES).map((file) => ({ params: { file } }));
}

export const GET: APIRoute = async ({ params }) => {
	const file = params.file!;
	const source = path.join(process.cwd(), "node_modules/pdfjs-dist", FILES[file], file);
	return new Response(new Uint8Array(await readFile(source)), {
		headers: { "Content-Type": file.endsWith(".mjs") ? "text/javascript" : "application/wasm" },
	});
};
