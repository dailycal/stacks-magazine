import rss from "@astrojs/rss";
import type { APIRoute } from "astro";
import { getImage } from "astro:assets";
import type { CollectionEntry } from "astro:content";
import { articleHref, getAllArticles } from "../lib/issues";
import { withBase } from "../lib/path";

// The site's RSS feed at /rss.xml: every article, newest first. Feed readers
// and RSS-to-email newsletter services poll it to pick up new articles.

// Width of the feed's article images, enough for an email's content column.
const IMAGE_WIDTH = 1200;

const pacificHour = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/Los_Angeles",
	hour: "numeric",
	hourCycle: "h23",
});

/**
 * Midnight Pacific time on an article's publishDate, used as its feed date.
 * (publishDate itself is midnight UTC, i.e. 4 or 5 p.m. Pacific the day
 * before.) RSS-to-email services only send items dated after their last
 * send, so an article must be live before the first send on its publishDate.
 * @param publishDate The article's publishDate.
 * @returns The instant of midnight Pacific on that date.
 */
function midnightPacific(publishDate: Date): Date {
	const day = publishDate.toISOString().slice(0, 10);
	// Midnight PST is 08:00 UTC. If that instant reads as 1 a.m. in
	// Los Angeles, the date is in daylight time and midnight PDT is an hour
	// earlier. (DST changes at 2 a.m., so midnight always has the day's
	// starting offset.)
	const midnightPST = new Date(`${day}T08:00:00Z`);
	const hour = Number(pacificHour.format(midnightPST));
	return new Date(midnightPST.getTime() - hour * 60 * 60 * 1000);
}

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

/**
 * The absolute URL of an article's featured image for the feed, resized to
 * IMAGE_WIDTH when it's an image in src/assets.
 * @param image The article's featuredImage.
 * @param site The site URL.
 * @returns The image URL, or undefined if the article has no featured image.
 */
async function feedImageURL(
	image: CollectionEntry<"articles">["data"]["featuredImage"],
	site: URL,
): Promise<string | undefined> {
	if (!image) return undefined;
	// A full external URL, or a public/ file referenced by its site-root path
	if (typeof image === "string") return new URL(withBase(image), site).href;
	const resized = await getImage({
		src: image,
		width: Math.min(IMAGE_WIDTH, image.width),
		format: "jpg",
	});
	return new URL(resized.src, site).href;
}

export const GET: APIRoute = async ({ site }) => {
	// Astro.site is always set (see astro.config.mjs)
	const siteURL = site!;
	const articles = (await getAllArticles()).sort(
		(a, b) => b.entry.data.publishDate.getTime() - a.entry.data.publishDate.getTime(),
	);

	const items = await Promise.all(
		articles.map(async (article) => {
			const { title, subheadline, excerpt, authors, publishDate, section, featuredImage } =
				article.entry.data;
			const imageURL = await feedImageURL(featuredImage, siteURL);
			return {
				title,
				link: new URL(articleHref(article), siteURL).href,
				pubDate: midnightPacific(publishDate),
				description: excerpt ?? subheadline,
				categories: [section],
				// RSS's own <author> must be an email address, so bylines go in
				// <dc:creator>, one per author.
				customData: [
					...authors.map((name) => `<dc:creator>${escapeXml(name)}</dc:creator>`),
					imageURL ? `<media:content url="${escapeXml(imageURL)}" medium="image" />` : "",
				].join(""),
			};
		}),
	);

	return rss({
		title: "Stacks Magazine",
		description: "Stacks is The Daily Californian's official magazine.",
		site: new URL(withBase("/"), siteURL).href,
		xmlns: {
			dc: "http://purl.org/dc/elements/1.1/",
			media: "http://search.yahoo.com/mrss/",
			atom: "http://www.w3.org/2005/Atom",
		},
		customData: [
			"<language>en-us</language>",
			`<atom:link href="${new URL(withBase("/rss.xml"), siteURL).href}" rel="self" type="application/rss+xml" />`,
		].join(""),
		items,
	});
};
