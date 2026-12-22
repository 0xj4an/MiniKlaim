/**
 * The app icon from the brand kit (marca/files/app-icons), as SVG text. The
 * PNG routes (icon-192, icon-512, the maskable icon, apple-icon, splash)
 * draw it with next/og, so the kit is the one source and no binary lives in
 * the repo. Provenance metadata is stripped; the shapes are unchanged.
 */

/** White square, the orange block on its ink edge and drop, "MK" in white. */
export const ICON_LIGHT_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" fill="#ffffff"/><polygon points="256.0,84.3 416.2,176.7 416.2,361.7 256.0,454.1 95.8,361.7 95.8,176.7" fill="#1b2140"/><polygon points="256.0,62.3 416.2,154.7 416.2,339.7 256.0,432.1 95.8,339.7 95.8,154.7" fill="#f2541b" stroke="#1b2140" stroke-width="19.8144" stroke-linejoin="round"/><path transform="translate(171.47 302.67) scale(0.15904)" d="M376 -700H515Q520 -700 523.5 -696.5Q527 -693 527 -688V-12Q527 -7 523.5 -3.5Q520 0 515 0H373Q368 0 364.5 -3.5Q361 -7 361 -12V-441Q361 -445 359.0 -445.5Q357 -446 355 -443L285 -321Q281 -313 279 -313Q277 -313 272 -321L202 -443Q200 -446 198.0 -446.0Q196 -446 196 -442V-12Q196 -7 192.5 -3.5Q189 0 184 0H42Q37 0 33.5 -3.5Q30 -7 30 -12V-688Q30 -693 33.5 -696.5Q37 -700 42 -700H182Q192 -700 197 -692L277 -547Q280 -543 283 -547L361 -692Q365 -700 376 -700ZM593 -12V-688Q593 -693 596.5 -696.5Q600 -700 605 -700H747Q752 -700 755.5 -696.5Q759 -693 759 -688V-462Q759 -458 761.0 -458.0Q763 -458 765 -461L870 -691Q874 -700 884 -700H1034Q1041 -700 1043.5 -696.5Q1046 -693 1043 -686L898 -392Q897 -388 897 -386L1049 -14Q1050 -12 1050 -8Q1050 0 1040 0H889Q878 0 875 -9L785 -243Q784 -246 782.0 -246.0Q780 -246 778 -243L760 -207Q759 -205 759 -201V-12Q759 -7 755.5 -3.5Q752 0 747 0H605Q600 0 596.5 -3.5Q593 -7 593 -12Z" fill="#ffffff"/></svg>`;

/** The same mark inside the maskable safe zone, on the app background. */
export const ICON_MASKABLE_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" fill="#f5f7f9"/><polygon points="256.0,132.2 371.5,198.9 371.5,332.2 256.0,398.8 140.5,332.2 140.5,198.9" fill="#1b2140"/><polygon points="256.0,116.3 371.5,183.0 371.5,316.3 256.0,383.0 140.5,316.3 140.5,183.0" fill="#f2541b" stroke="#1b2140" stroke-width="14.284799999999999" stroke-linejoin="round"/><path transform="translate(195.06 289.65) scale(0.11466)" d="M376 -700H515Q520 -700 523.5 -696.5Q527 -693 527 -688V-12Q527 -7 523.5 -3.5Q520 0 515 0H373Q368 0 364.5 -3.5Q361 -7 361 -12V-441Q361 -445 359.0 -445.5Q357 -446 355 -443L285 -321Q281 -313 279 -313Q277 -313 272 -321L202 -443Q200 -446 198.0 -446.0Q196 -446 196 -442V-12Q196 -7 192.5 -3.5Q189 0 184 0H42Q37 0 33.5 -3.5Q30 -7 30 -12V-688Q30 -693 33.5 -696.5Q37 -700 42 -700H182Q192 -700 197 -692L277 -547Q280 -543 283 -547L361 -692Q365 -700 376 -700ZM593 -12V-688Q593 -693 596.5 -696.5Q600 -700 605 -700H747Q752 -700 755.5 -696.5Q759 -693 759 -688V-462Q759 -458 761.0 -458.0Q763 -458 765 -461L870 -691Q874 -700 884 -700H1034Q1041 -700 1043.5 -696.5Q1046 -693 1043 -686L898 -392Q897 -388 897 -386L1049 -14Q1050 -12 1050 -8Q1050 0 1040 0H889Q878 0 875 -9L785 -243Q784 -246 782.0 -246.0Q780 -246 778 -243L760 -207Q759 -205 759 -201V-12Q759 -7 755.5 -3.5Q752 0 747 0H605Q600 0 596.5 -3.5Q593 -7 593 -12Z" fill="#ffffff"/></svg>`;

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
