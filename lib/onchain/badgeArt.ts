// Pure data: SVG art + ERC-1155 metadata for each badge id. No "use client",
// no React, no server-key imports. Safe to import from route handlers (to serve
// metadata/image) and from client components (to render the icon).
//
// Ids are grouped contiguously by category (see lib/onchain/badges.ts), each
// group starting with a "first" entry badge: territory 1-9, runs 10-15,
// single-run 16-19, distance 20-25, streaks 26-33, cities 34-42, conquest
// 43-47, countries 48-55. From 64 on, ids are assigned in approval order and
// mix categories; badgeCatalog.ts BADGE_GROUPS puts each in its ladder.
// 56-63 (crew) and 68, 74-77, 79, 80, 89, 90, 92, 93 (gated) are not here yet.

import { type BadgeTheme, badgeFrameSvg } from "@/lib/onchain/badgeFrame";

export type BadgeMeta = { name: string; description: string };

// Canonical English copy. Mirrors the badge ids in lib/onchain/badges.ts; kept
// here so on-chain metadata is locale-independent.
export const BADGE_META: Record<number, BadgeMeta> = {
  1: { name: "First block", description: "Own your first block" },
  2: { name: "Five blocks", description: "Own 5 blocks" },
  3: { name: "Mayor", description: "Own 20 blocks" },
  4: { name: "Hundred", description: "Own 100 blocks" },
  5: { name: "Baron", description: "Own 250 blocks" },
  6: { name: "Duke", description: "Own 500 blocks" },
  7: { name: "Kingdom", description: "Own 1,000 blocks" },
  8: { name: "Empire", description: "Own 2,500 blocks" },
  9: { name: "Dominion", description: "Own 10,000 blocks" },
  10: { name: "First steps", description: "Finish your first run" },
  11: { name: "Steady", description: "Finish 50 runs" },
  12: { name: "Veteran", description: "Finish 100 runs" },
  13: { name: "Relentless", description: "Finish 250 runs" },
  14: { name: "Machine", description: "Finish 500 runs" },
  15: { name: "Legend", description: "Finish 1,000 runs" },
  16: { name: "Big run", description: "5 blocks in one run" },
  17: { name: "10K", description: "10 km in one run" },
  18: { name: "Half marathon", description: "21 km in one run" },
  19: { name: "Full marathon", description: "42 km in one run" },
  20: { name: "Pacer", description: "Cover 50 km in total" },
  21: { name: "Roadrunner", description: "Cover 100 km in total" },
  22: { name: "Ultra", description: "Cover 500 km in total" },
  23: { name: "Iron legs", description: "Cover 1,000 km in total" },
  24: { name: "Earthstrider", description: "Cover 5,000 km in total" },
  25: { name: "Equator", description: "Cover 40,000 km in total (around the world)" },
  26: { name: "Three days", description: "3 days in a row" },
  27: { name: "One week", description: "7 days in a row" },
  28: { name: "Two weeks", description: "14 days in a row" },
  29: { name: "One month", description: "30 days in a row" },
  30: { name: "Two months", description: "60 days in a row" },
  31: { name: "Three months", description: "90 days in a row" },
  32: { name: "Six months", description: "180 days in a row" },
  33: { name: "One year", description: "365 days in a row" },
  34: { name: "First city", description: "Own blocks in your first city" },
  35: { name: "Explorer", description: "Own blocks in 3 cities" },
  36: { name: "Wanderer", description: "Own blocks in 10 cities" },
  37: { name: "Pioneer", description: "Own blocks in 25 cities" },
  38: { name: "Cartographer", description: "Own blocks in 50 cities" },
  39: { name: "Atlas", description: "Own blocks in 100 cities" },
  40: { name: "Voyager", description: "Own blocks in 250 cities" },
  41: { name: "Odyssey", description: "Own blocks in 500 cities" },
  42: { name: "Worldwalker", description: "Own blocks in 1,000 cities" },
  43: { name: "First blood", description: "Capture 1 block from a rival" },
  44: { name: "Raider", description: "Capture 25 blocks from rivals" },
  45: { name: "Warlord", description: "Capture 100 blocks from rivals" },
  46: { name: "Conqueror", description: "Capture 500 blocks from rivals" },
  47: { name: "Overlord", description: "Capture 1,000 blocks from rivals" },
  48: { name: "First country", description: "Own blocks in your first country" },
  49: { name: "Border crosser", description: "Own blocks in 2 countries" },
  50: { name: "Globetrotter", description: "Own blocks in 5 countries" },
  51: { name: "World citizen", description: "Own blocks in 10 countries" },
  52: { name: "Continental", description: "Own blocks in 25 countries" },
  53: { name: "Planetary", description: "Own blocks in 50 countries" },
  54: { name: "Hemispheric", description: "Own blocks in 100 countries" },
  55: { name: "Worldwide", description: "Own blocks in 195 countries (all of them)" },
  // B048 and B051 (2026-12-21).
  64: { name: "Ten runs", description: "Finish 10 runs" },
  65: { name: "Twenty-five runs", description: "Finish 25 runs" },
  66: { name: "Regular", description: "Runs of 10+ blocks on 4 days of one week" },
  67: { name: "Sovereign", description: "Own 25,000 blocks" },
  69: { name: "Titan", description: "Own 50,000 blocks" },
  70: { name: "Colossus", description: "Own 100,000 blocks" },
  71: { name: "Behemoth", description: "Own 250,000 blocks" },
  72: { name: "Leviathan", description: "Own 500,000 blocks" },
  73: { name: "Mythic", description: "Own 1,000,000 blocks" },
  74: { name: "Road trip", description: "Cover 100 km in a single run" },
  75: { name: "Journey", description: "Cover 250 km in a single run" },
  76: { name: "Expedition", description: "Cover 500 km in a single run" },
  77: { name: "Crossing", description: "Cover 1,000 km in a single run" },
  68: { name: "Tyrant", description: "Capture 2,500 blocks from rivals" },
  78: { name: "Trekker", description: "Cover 250 km in total" },
  79: { name: "Scourge", description: "Capture 5,000 blocks from rivals" },
  80: { name: "Unstoppable", description: "Capture 10,000 blocks from rivals" },
  81: { name: "Sweep", description: "Capture 25 blocks in a single run" },
  82: { name: "Landslide", description: "Capture 100 blocks in a single run" },
  83: { name: "Blitz", description: "Capture 500 blocks in a single run" },
  84: { name: "Neighborhood", description: "Own 50 blocks" },
  85: { name: "Skirmish", description: "Capture 10 blocks from rivals" },
  86: { name: "Roamer", description: "Own blocks in 5 cities" },
  87: { name: "5K", description: "Cover 5 km in a single run" },
  88: { name: "Warm-up", description: "Cover 10 km in total" },
  89: { name: "Storm", description: "Capture 1,000 blocks in a single run" },
  90: { name: "Hurricane", description: "Capture 2,500 blocks in a single run" },
  91: { name: "Downpour", description: "Capture 250 blocks in a single run" },
  92: { name: "Typhoon", description: "Capture 5,000 blocks in a single run" },
  93: { name: "Cataclysm", description: "Capture 10,000 blocks in a single run" },
  100: { name: "League podium", description: "Finish top 3 in your league" },
  101: { name: "5 league podiums", description: "Finish top 3 in your league 5 times" },
  102: { name: "20 league podiums", description: "Finish top 3 in your league 20 times" },
  95: { name: "Challenger", description: "Finish 1 weekly challenge" },
  96: { name: "Contender", description: "Finish 4 weekly challenges" },
  97: { name: "Champion", description: "Finish 12 weekly challenges" },
  98: { name: "Hall of fame", description: "Finish 26 weekly challenges" },
  99: { name: "Immortal", description: "Finish 52 weekly challenges" },
  56: { name: "Recruiter", description: "Bring 1 friend who counts in your crew" },
  57: { name: "Captain", description: "Bring 3 friends who count in your crew" },
  58: { name: "Commander", description: "Bring 10 friends who count in your crew" },
  59: { name: "General", description: "Bring 25 friends who count in your crew" },
  60: { name: "Squad", description: "Your crew captures 500 blocks" },
  61: { name: "Company", description: "Your crew captures 2,000 blocks" },
  62: { name: "Legion", description: "Your crew captures 10,000 blocks" },
  63: { name: "Recruit", description: "Join a crew by invite and play 3 days in your first 2 weeks" },
  94: { name: "Stroll", description: "Cover 2 km in a single run" },
  103: { name: "Season 1 Top 10", description: "Top 10 of your city in Season 1 (Jan 2027)" },
  104: { name: "City Duel Winner", description: "Played 2 days for the winning city in the Jan 2027 city duel" },
};

/** Spanish copy, parallel to BADGE_META. Single source for localized display. */
export const BADGE_META_ES: Record<number, BadgeMeta> = {
  1: { name: "Primera cuadra", description: "Ten tu primera cuadra" },
  2: { name: "Cinco cuadras", description: "Ten 5 cuadras" },
  3: { name: "Alcalde", description: "Ten 20 cuadras" },
  4: { name: "Centena", description: "Ten 100 cuadras" },
  5: { name: "Barón", description: "Ten 250 cuadras" },
  6: { name: "Duque", description: "Ten 500 cuadras" },
  7: { name: "Reino", description: "Ten 1.000 cuadras" },
  8: { name: "Imperio", description: "Ten 2.500 cuadras" },
  9: { name: "Dominio", description: "Ten 10.000 cuadras" },
  10: { name: "Primeros pasos", description: "Termina tu primera ruta" },
  11: { name: "Constante", description: "Termina 50 rutas" },
  12: { name: "Veterano", description: "Termina 100 rutas" },
  13: { name: "Implacable", description: "Termina 250 rutas" },
  14: { name: "Máquina", description: "Termina 500 rutas" },
  15: { name: "Leyenda", description: "Termina 1.000 rutas" },
  16: { name: "Gran ruta", description: "5 cuadras en una ruta" },
  17: { name: "10K", description: "10 km en una ruta" },
  18: { name: "Media maratón", description: "21 km en una ruta" },
  19: { name: "Maratón completa", description: "42 km en una ruta" },
  20: { name: "Marcapaso", description: "Recorre 50 km en total" },
  21: { name: "Corredor", description: "Recorre 100 km en total" },
  22: { name: "Ultra", description: "Recorre 500 km en total" },
  23: { name: "Piernas de hierro", description: "Recorre 1.000 km en total" },
  24: { name: "Caminante terrestre", description: "Recorre 5.000 km en total" },
  25: { name: "Ecuador", description: "Recorre 40.000 km (la vuelta al mundo)" },
  26: { name: "Tres días", description: "3 días seguidos" },
  27: { name: "Una semana", description: "7 días seguidos" },
  28: { name: "Dos semanas", description: "14 días seguidos" },
  29: { name: "Un mes", description: "30 días seguidos" },
  30: { name: "Dos meses", description: "60 días seguidos" },
  31: { name: "Tres meses", description: "90 días seguidos" },
  32: { name: "Seis meses", description: "180 días seguidos" },
  33: { name: "Un año", description: "365 días seguidos" },
  34: { name: "Primera ciudad", description: "Cuadras en tu primera ciudad" },
  35: { name: "Explorador", description: "Cuadras en 3 ciudades" },
  36: { name: "Trotamundos", description: "Cuadras en 10 ciudades" },
  37: { name: "Pionero", description: "Cuadras en 25 ciudades" },
  38: { name: "Cartógrafo", description: "Cuadras en 50 ciudades" },
  39: { name: "Atlas", description: "Cuadras en 100 ciudades" },
  40: { name: "Viajero", description: "Cuadras en 250 ciudades" },
  41: { name: "Odisea", description: "Cuadras en 500 ciudades" },
  42: { name: "Caminamundos", description: "Cuadras en 1.000 ciudades" },
  43: { name: "Primera sangre", description: "Quítale 1 cuadra a un rival" },
  44: { name: "Saqueador", description: "Quítales 25 cuadras a rivales" },
  45: { name: "Señor de la guerra", description: "Quítales 100 cuadras a rivales" },
  46: { name: "Conquistador", description: "Quítales 500 cuadras a rivales" },
  47: { name: "Señor supremo", description: "Quítales 1.000 cuadras a rivales" },
  48: { name: "Primer país", description: "Cuadras en tu primer país" },
  49: { name: "Cruzafronteras", description: "Cuadras en 2 países" },
  50: { name: "Trotaglobos", description: "Cuadras en 5 países" },
  51: { name: "Ciudadano del mundo", description: "Cuadras en 10 países" },
  52: { name: "Continental", description: "Cuadras en 25 países" },
  53: { name: "Planetario", description: "Cuadras en 50 países" },
  54: { name: "Hemisférico", description: "Cuadras en 100 países" },
  55: { name: "Mundial", description: "Cuadras en 195 países (todos)" },
  64: { name: "Diez rutas", description: "Termina 10 rutas" },
  65: { name: "Veinticinco rutas", description: "Termina 25 rutas" },
  66: { name: "Habitual", description: "Rutas de 10+ cuadras en 4 días de una semana" },
  67: { name: "Soberano", description: "Ten 25.000 cuadras" },
  69: { name: "Titán", description: "Ten 50.000 cuadras" },
  70: { name: "Coloso", description: "Ten 100.000 cuadras" },
  71: { name: "Behemot", description: "Ten 250.000 cuadras" },
  72: { name: "Leviatán", description: "Ten 500.000 cuadras" },
  73: { name: "Mítico", description: "Ten 1.000.000 cuadras" },
  74: { name: "Viaje", description: "Recorre 100 km en una ruta" },
  75: { name: "Gran viaje", description: "Recorre 250 km en una ruta" },
  76: { name: "Expedición", description: "Recorre 500 km en una ruta" },
  77: { name: "Travesía", description: "Recorre 1.000 km en una ruta" },
  68: { name: "Tirano", description: "Captura 2.500 cuadras de rivales" },
  78: { name: "Fondista", description: "Recorre 250 km en total" },
  79: { name: "Azote", description: "Captura 5.000 cuadras de rivales" },
  80: { name: "Imparable", description: "Captura 10.000 cuadras de rivales" },
  81: { name: "Barrida", description: "Captura 25 cuadras en una ruta" },
  82: { name: "Avalancha", description: "Captura 100 cuadras en una ruta" },
  83: { name: "Relámpago", description: "Captura 500 cuadras en una ruta" },
  84: { name: "Barrio", description: "Ten 50 cuadras" },
  85: { name: "Escaramuza", description: "Quítales 10 cuadras a rivales" },
  86: { name: "Andariego", description: "Cuadras en 5 ciudades" },
  87: { name: "5K", description: "Recorre 5 km en una ruta" },
  88: { name: "Calentamiento", description: "Recorre 10 km en total" },
  89: { name: "Tormenta", description: "Captura 1.000 cuadras en una ruta" },
  90: { name: "Huracán", description: "Captura 2.500 cuadras en una ruta" },
  91: { name: "Aguacero", description: "Captura 250 cuadras en una ruta" },
  92: { name: "Tifón", description: "Captura 5.000 cuadras en una ruta" },
  93: { name: "Cataclismo", description: "Captura 10.000 cuadras en una ruta" },
  100: { name: "Podio de liga", description: "Termina entre los 3 primeros de tu liga" },
  101: { name: "5 podios de liga", description: "Termina entre los 3 primeros de tu liga 5 veces" },
  102: { name: "20 podios de liga", description: "Termina entre los 3 primeros de tu liga 20 veces" },
  95: { name: "Retador", description: "Completa 1 reto semanal" },
  96: { name: "Contendiente", description: "Completa 4 retos semanales" },
  97: { name: "Campeón", description: "Completa 12 retos semanales" },
  98: { name: "Salón de la fama", description: "Completa 26 retos semanales" },
  99: { name: "Inmortal", description: "Completa 52 retos semanales" },
  56: { name: "Reclutador", description: "Trae 1 amigo que cuente en tu crew" },
  57: { name: "Capitán", description: "Trae 3 amigos que cuenten en tu crew" },
  58: { name: "Comandante", description: "Trae 10 amigos que cuenten en tu crew" },
  59: { name: "General", description: "Trae 25 amigos que cuenten en tu crew" },
  60: { name: "Escuadra", description: "Tu crew captura 500 cuadras" },
  61: { name: "Compañía", description: "Tu crew captura 2.000 cuadras" },
  62: { name: "Legión", description: "Tu crew captura 10.000 cuadras" },
  63: { name: "Recluta", description: "Únete a una crew con una invitación y juega 3 días en tus primeras 2 semanas" },
  94: { name: "Paseo", description: "Recorre 2 km en una ruta" },
  103: { name: "Top 10 Temporada 1", description: "Top 10 de tu ciudad en la Temporada 1 (enero 2027)" },
  104: { name: "Ganador del duelo", description: "Jugaste 2 d\u00edas por la ciudad ganadora en el duelo de enero 2027" },
};

export const BADGE_IDS_WITH_ART = Object.keys(BADGE_META).map(Number);

/** Localized name + description for a badge id. */
export function badgeCopy(id: number, locale: "en" | "es"): BadgeMeta {
  const meta =
    (locale === "es" ? BADGE_META_ES[id] : BADGE_META[id]) ?? BADGE_META[id];
  return meta ?? { name: `Badge #${id}`, description: "" };
}

/** Pointy-top hexagon path centered at (cx,cy) with circumradius r. */
function hex(cx: number, cy: number, r: number): string {
  const s = (r * Math.sqrt(3)) / 2;
  const h = r / 2;
  const p = [
    [cx, cy - r],
    [cx + s, cy - h],
    [cx + s, cy + h],
    [cx, cy + r],
    [cx - s, cy + h],
    [cx - s, cy - h],
  ];
  return `M${p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" L")} Z`;
}

function num(value: string, size: number): string {
  return `<text x="128" y="146" font-size="${size}" font-weight="800" text-anchor="middle" fill="#fff" font-family="Arial, Helvetica, sans-serif">${value}</text>`;
}

// Two-line km figure (same family as Marathon "10K"), for single-run distances.
function kmFigure(value: string): string {
  return `<text x="128" y="126" font-size="50" font-weight="800" text-anchor="middle" fill="#fff" font-family="Arial, Helvetica, sans-serif">${value}</text><text x="128" y="158" font-size="22" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial, Helvetica, sans-serif">KM</text>`;
}

const FLAME = `<path d="M128 76 C112 104 104 118 104 142 a24 24 0 0 0 48 0 c0 -22 -10 -36 -24 -66 Z" fill="#fff"/>`;

function flameNum(value: string, size = 34, dy = 156): string {
  return `${FLAME}<text x="128" y="${dy}" font-size="${size}" font-weight="800" text-anchor="middle" fill="#ea580c" font-family="Arial, Helvetica, sans-serif">${value}</text>`;
}

// Tiered badges: a small white motif up top + a number below.
function motifNum(motif: string, value: string, size = 30): string {
  return `${motif}<text x="128" y="180" font-size="${size}" font-weight="800" text-anchor="middle" fill="#fff" font-family="Arial, Helvetica, sans-serif">${value}</text>`;
}

const M_CROWN = `<path d="M104 110 L99 74 L116 92 L128 70 L140 92 L157 74 L152 110 Z" fill="#fff"/><rect x="104" y="110" width="48" height="10" rx="2" fill="#fff"/>`;
const M_ROAD = `<path d="M114 72 L102 116 M142 72 L154 116" stroke="#fff" stroke-width="9" stroke-linecap="round" fill="none"/><line x1="128" y1="74" x2="128" y2="114" stroke="#fff" stroke-width="6" stroke-dasharray="7 9" stroke-linecap="round"/>`;
const M_PIN = `<path d="M128 64 a24 24 0 0 1 24 24 c0 17 -24 40 -24 40 c0 0 -24 -23 -24 -40 a24 24 0 0 1 24 -24 Z" fill="#fff"/><circle cx="128" cy="88" r="8.5" fill="#ea580c"/>`;
const M_FLAG = `<line x1="108" y1="66" x2="108" y2="120" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="M110 70 H156 L144 86 L156 102 H110 Z" fill="#fff"/>`;
const M_SWORDS = `<g stroke="#fff" stroke-width="8" stroke-linecap="round"><line x1="103" y1="70" x2="150" y2="118"/><line x1="153" y1="70" x2="106" y2="118"/></g><circle cx="103" cy="70" r="6" fill="#fff"/><circle cx="153" cy="70" r="6" fill="#fff"/>`;
const M_GLOBE = `<circle cx="128" cy="90" r="27" fill="none" stroke="#fff" stroke-width="6"/><ellipse cx="128" cy="90" rx="11" ry="27" fill="none" stroke="#fff" stroke-width="5"/><line x1="101" y1="90" x2="155" y2="90" stroke="#fff" stroke-width="5"/>`;

// B051 (Design, 2026-12-21). Best-run blocks ladder.
const M_BOLT = `<path d="M138 62 L106 102 H124 L116 130 L152 88 H133 Z" fill="#fff"/>`;
// A week: calendar with four filled hexes (four days played).
const M_WEEK = `<rect x="98" y="74" width="60" height="50" rx="7" fill="none" stroke="#fff" stroke-width="6"/><line x1="98" y1="90" x2="158" y2="90" stroke="#fff" stroke-width="6"/><line x1="113" y1="64" x2="113" y2="80" stroke="#fff" stroke-width="6" stroke-linecap="round"/><line x1="143" y1="64" x2="143" y2="80" stroke="#fff" stroke-width="6" stroke-linecap="round"/><g fill="#fff">${[
  [107, 106],
  [121, 106],
  [135, 106],
  [149, 106],
]
  .map(([x, y]) => `<path d="${hex(x, y, 5)}"/>`)
  .join("")}</g>`;

// Single white hexagon (one block).
const ONE_BLOCK = `<path d="${hex(128, 126, 48)}" fill="#fff"/>`;

// White glyph per badge id, drawn in the 256x256 medallion space (center ~128,128).
const GLYPHS: Record<number, string> = {
  // Territory.
  1: ONE_BLOCK,
  2: `<g fill="#fff">${[
    [104, 104],
    [152, 104],
    [80, 146],
    [128, 146],
    [176, 146],
  ]
    .map(([x, y]) => `<path d="${hex(x, y, 22)}"/>`)
    .join("")}</g>`,
  3: `<path d="M92 162 L84 100 L112 128 L128 96 L144 128 L168 100 L160 162 Z" fill="#fff"/><rect x="92" y="162" width="72" height="16" rx="3" fill="#fff"/>`,
  4: num("100", 56),
  5: motifNum(M_CROWN, "250", 28),
  6: motifNum(M_CROWN, "500", 28),
  7: motifNum(M_CROWN, "1K", 32),
  8: motifNum(M_CROWN, "2.5K", 26),
  9: motifNum(M_CROWN, "10K", 30),
  // Runs.
  10: `<g stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"><line x1="102" y1="82" x2="102" y2="178"/></g><path d="M104 88 H166 L150 110 L166 132 H104 Z" fill="#fff"/>`,
  11: `<path d="M128 78 L170 94 V134 C170 164 151 181 128 190 C105 181 86 164 86 134 V94 Z" fill="#fff"/><text x="128" y="146" font-size="34" font-weight="800" text-anchor="middle" fill="#ea580c" font-family="Arial, Helvetica, sans-serif">50</text>`,
  12: motifNum(M_FLAG, "100", 28),
  13: motifNum(M_FLAG, "250", 28),
  14: motifNum(M_FLAG, "500", 28),
  15: motifNum(M_FLAG, "1K", 30),
  // Single-run feats.
  16: `<path d="M142 74 L100 142 H124 L114 182 L160 110 H134 Z" fill="#fff"/>`,
  17: num("10K", 46),
  18: kmFigure("21"),
  19: kmFigure("42"),
  // Lifetime distance.
  20: motifNum(M_ROAD, "50"),
  21: motifNum(M_ROAD, "100", 28),
  22: motifNum(M_ROAD, "500", 28),
  23: motifNum(M_ROAD, "1K", 30),
  24: motifNum(M_ROAD, "5K", 30),
  25: motifNum(M_ROAD, "40K", 28),
  // Streaks.
  26: flameNum("3"),
  27: flameNum("7"),
  28: flameNum("14", 28, 154),
  29: flameNum("30", 28, 154),
  30: flameNum("60", 28, 154),
  31: flameNum("90", 28, 154),
  32: flameNum("180", 22, 152),
  33: flameNum("365", 22, 152),
  // Cities.
  34: motifNum(M_PIN, "1"),
  35: motifNum(M_PIN, "3"),
  36: motifNum(M_PIN, "10"),
  37: motifNum(M_PIN, "25"),
  38: motifNum(M_PIN, "50"),
  39: motifNum(M_PIN, "100", 28),
  40: motifNum(M_PIN, "250", 28),
  41: motifNum(M_PIN, "500", 28),
  42: motifNum(M_PIN, "1K", 30),
  // Conquest.
  43: motifNum(M_SWORDS, "1"),
  44: motifNum(M_SWORDS, "25"),
  45: motifNum(M_SWORDS, "100", 28),
  46: motifNum(M_SWORDS, "500", 28),
  47: motifNum(M_SWORDS, "1K", 30),
  // Countries.
  48: motifNum(M_GLOBE, "1"),
  49: motifNum(M_GLOBE, "2"),
  50: motifNum(M_GLOBE, "5"),
  51: motifNum(M_GLOBE, "10"),
  52: motifNum(M_GLOBE, "25"),
  53: motifNum(M_GLOBE, "50"),
  54: motifNum(M_GLOBE, "100", 28),
  55: motifNum(M_GLOBE, "195", 28),
  // B048 and B051. Runs count.
  64: motifNum(M_FLAG, "10"),
  65: motifNum(M_FLAG, "25"),
  // Weekly. A number, not words: the image is the same in every language.
  66: motifNum(M_WEEK, "4", 30),
  // Blocks owned.
  84: num("50", 56),
  67: motifNum(M_CROWN, "25K", 28),
  69: motifNum(M_CROWN, "50K", 28),
  70: motifNum(M_CROWN, "100K", 26),
  71: motifNum(M_CROWN, "250K", 26),
  72: motifNum(M_CROWN, "500K", 26),
  73: motifNum(M_CROWN, "1M", 30),
  // Conquests.
  85: motifNum(M_SWORDS, "10"),
  // Best run, blocks.
  81: motifNum(M_BOLT, "25"),
  82: motifNum(M_BOLT, "100", 28),
  91: motifNum(M_BOLT, "250", 28),
  83: motifNum(M_BOLT, "500", 28),
  // Best run, distance.
  87: num("5K", 46),
  94: kmFigure("2"),
  // Lifetime distance.
  88: motifNum(M_ROAD, "10"),
  78: motifNum(M_ROAD, "250", 28),
  // Cities.
  86: motifNum(M_PIN, "5"),
};

/**
 * Version of the badge art. Bump it whenever the art changes: the metadata
 * points wallets at `/image?v=<version>`, and the image route is cached as
 * immutable, so a new version is a new URL that every cache fetches again.
 * 2 = the brand frame (B074 step 6, owner 2026-12-22: all 99 ids, held ones too).
 */
export const BADGE_ART_VERSION = 2;

/**
 * Full standalone SVG for a badge id: the on-chain image, also drawn inline in
 * the UI. The brand frame (badgeFrame.ts, generated from the brand source).
 * viewBox is fixed at 256; `size` sets the rendered width/height.
 */
export function badgeSvg(
  id: number,
  size = 256,
  theme: BadgeTheme = "light",
): string {
  return badgeFrameSvg(id, size, theme);
}

/** The art before the brand frame (art version 1). Kept for one release to compare; remove after. */
export function legacyBadgeSvg(id: number, size = 256): string {
  const glyph = GLYPHS[id] ?? "";
  const gid = `mkb-g${id}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256" role="img">
  <defs>
    <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fb923c"/>
      <stop offset="1" stop-color="#ea580c"/>
    </linearGradient>
  </defs>
  <path d="${hex(128, 128, 112)}" fill="url(#${gid})" stroke="#9a3412" stroke-width="6" stroke-linejoin="round"/>
  <path d="${hex(128, 128, 90)}" fill="none" stroke="#fff" stroke-opacity="0.4" stroke-width="3"/>
  ${glyph}
</svg>`;
}
