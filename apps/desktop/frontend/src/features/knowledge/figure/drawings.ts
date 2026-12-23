// Flat drawings for the one-picture explanations. Every drawing is plain SVG markup made here;
// article data only chooses drawings by name and position, so no text from outside enters the markup.
const ink = "#22384f";
export const tones = {
  blue: "#3f7fc1", green: "#2f9e78", orange: "#ee8f3c", red: "#e0674c", purple: "#7a68c4", yellow: "#ffc94d", teal: "#2b8a8f", grey: "#8596a6",
} as const;
export type Tone = keyof typeof tones;
interface Style { tone: string; look: string }
type Drawing = (style: Style) => string;

const place = (x: number, y: number, s: number, body: string) => `<g transform="translate(${x} ${y}) scale(${s})">${body}</g>`;
const range = (count: number) => Array.from({ length: count }, (_, index) => index);
const shadow = (x: number, y: number, rx: number) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${Math.round(rx / 13)}" fill="#12384a" opacity=".16"/>`;
const bolt = (x: number, y: number, s: number, fill = "#ffb52e") => `<path transform="translate(${x} ${y}) scale(${s})" d="M6-20L-10 4H0L-5 20 12-5H2z" fill="${fill}"/>`;

function panel(x: number, y: number, w: number, h: number, slant = 0, columns = 4, rows = 2) {
  const at = (u: number, v: number) => `${(x + u * w + slant * (1 - v)).toFixed(1)} ${(y + v * h).toFixed(1)}`;
  const lines = [...range(columns - 1).map(i => `M${at((i + 1) / columns, 0)}L${at((i + 1) / columns, 1)}`),
    ...range(rows - 1).map(i => `M${at(0, (i + 1) / rows)}L${at(1, (i + 1) / rows)}`)].join("");
  return `<path d="M${at(0, 0)}L${at(1, 0)}L${at(1, 1)}L${at(0, 1)}Z" fill="#2f6fb7" stroke="#eaf4ff" stroke-width="4" stroke-linejoin="round"/>`
    + `<path d="M${at(0, 0)}L${at(.45, 0)}L${at(.2, 1)}L${at(0, 1)}Z" fill="#fff" opacity=".13"/><path d="${lines}" stroke="#a9cdf0" stroke-width="2"/>`;
}
const windows = (x: number, y: number, count: number, gap: number, w = 38, h = 32, fill = "#9fd3ea") => range(count).map(i =>
  `<rect x="${x + i * gap}" y="${y}" width="${w}" height="${h}" rx="4" fill="${fill}"/><path d="M${x + i * gap} ${y + h / 2}h${w}M${x + i * gap + w / 2} ${y}v${h}" stroke="#fff" stroke-width="3"/>`).join("");

const hair: Record<string, string> = {
  short: '<path d="M-40-6C-46-58 46-58 40-6C34-26 18-30 0-28C-18-30-34-24-40-6Z" fill="#3b2b25"/>',
  grey: '<path d="M-40 0C-46-56 46-56 40 0C37-16 32-24 24-28H-24C-32-24-37-16-40 0Z" fill="#a3aab2"/>',
  cap: '<path d="M-42-14C-42-58 42-58 42-14Z" fill="#ffc94d"/><path d="M-46-16H52a6 6 0 0 1 0 11H-46Z" fill="#eeb02c"/>',
  bun: '<circle cx="0" cy="-56" r="16" fill="#3b2b25"/><path d="M-40 0C-48-58 48-58 40 0C32-20 16-28 0-28C-16-28-32-20-40 0Z" fill="#3b2b25"/>',
};
const glasses = '<g fill="#ffffff55" stroke="#22384f" stroke-width="3.6"><circle cx="-14" cy="4" r="12"/><circle cx="16" cy="4" r="12"/><path d="M-2 3h6"/></g>';
const longHair = '<path d="M-44 0C-52-62 52-62 44 0L50 62Q30 74 24 56V-10H-24V56Q-30 74-50 62Z" fill="#54382b"/>';

export const drawings: Record<string, Drawing> = {
  sun: () => `<circle r="88" fill="#fff3c9" opacity=".55"/>${range(8).map(i => `<path d="M0-54V-70" transform="rotate(${i * 45})" stroke="#ffc94d" stroke-width="7" stroke-linecap="round"/>`).join("")}<circle r="40" fill="#ffc94d"/><circle r="30" fill="#ffd977"/>`,
  moon: () => '<circle r="56" fill="#fff" opacity=".14"/><path d="M12-34A34 34 0 1 0 34 12A27 27 0 0 1 12-34Z" fill="#ffe9a8"/>',
  stars: () => [[0, 0, 3], [150, -22, 3.4], [90, 70, 2.6], [-20, 140, 3], [176, 112, 2.6], [330, -90, 3], [420, -140, 2.6]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#ffe9a8" opacity=".9"/>`).join(""),
  cloud: () => '<path d="M20 60a24 24 0 0 1 4-47a36 36 0 0 1 68-6a28 28 0 0 1 34 53Z" fill="#fff" opacity=".95"/>',
  rain: () => '<path d="M20 60a24 24 0 0 1 4-47a36 36 0 0 1 68-6a28 28 0 0 1 34 53Z" fill="#a9bdcd"/><path d="M36 74l-8 22M66 74l-8 22M96 74l-8 22" stroke="#4f97d6" stroke-width="6" stroke-linecap="round"/>',
  snow: () => range(9).map(i => `<circle cx="${(i * 67) % 210}" cy="${(i * 41) % 130}" r="5" fill="#fff"/>`).join(""),
  tree: () => '<rect x="-5" y="-30" width="10" height="34" rx="4" fill="#9a6b4a"/><ellipse cx="0" cy="-62" rx="30" ry="38" fill="#4fae84"/><ellipse cx="-9" cy="-70" rx="15" ry="20" fill="#6cc49b"/>',
  factory: ({ look }) => `${shadow(160, 214, 190)}<rect x="10" y="86" width="300" height="126" fill="#fff6e6"/><rect x="10" y="86" width="300" height="16" fill="#1f3f63" opacity=".12"/><rect x="250" y="86" width="60" height="126" fill="#f1dfc2"/><path d="M-14 90L36 8H300L334 90Z" fill="#dfe9f1"/><path d="M-14 90H334V100H-14Z" fill="#b9cad8"/>`
    + (look === "bare" ? "" : range(3).map(i => panel(20 + i * 92, 20, 84, 58, 14, 3, 2)).join(""))
    + windows(26, 122, 3, 52, 38, 32, look === "lit" ? "#ffdf86" : "#9fd3ea")
    + '<rect x="186" y="136" width="54" height="76" rx="4" fill="#5b86ad"/><path d="M190 152h46M190 168h46M190 184h46M190 200h46" stroke="#7ea5c8" stroke-width="3"/><rect x="262" y="124" width="36" height="46" rx="5" fill="#fff" stroke="#8fa6b8" stroke-width="3"/>' + bolt(280, 147, .8),
  house: ({ look }) => `${shadow(120, 196, 140)}<rect x="24" y="92" width="192" height="104" fill="#fff6e6"/><path d="M4 96L74 14H226L240 96Z" fill="#d97b5e"/><path d="M4 96H240V105H4Z" fill="#b9614a"/>`
    + (look === "bare" ? "" : panel(66, 28, 76, 54, 26, 3, 2) + panel(146, 28, 76, 54, 8, 3, 2)) + windows(44, 118, 2, 118, 46, 36, look === "lit" ? "#ffdf86" : "#9fd3ea") + '<rect x="104" y="124" width="42" height="72" rx="4" fill="#8a6248"/><circle cx="138" cy="162" r="3.4" fill="#ffd977"/>',
  building: ({ tone }) => `${shadow(80, 262, 110)}<rect x="0" y="0" width="160" height="260" rx="6" fill="#eef3f7"/><rect x="118" y="0" width="42" height="260" fill="#d6e0e8"/><rect x="0" y="0" width="160" height="16" fill="${tone}"/>${range(5).map(i => windows(16, 34 + i * 42, 3, 46, 32, 26)).join("")}`,
  panels: () => `${shadow(130, 168, 150)}<path d="M50 110V166M210 110V166M50 140L90 92M210 140L236 92" stroke="#8fa6b8" stroke-width="9" stroke-linecap="round"/>${panel(0, 0, 220, 130, 46, 5, 3)}`,
  panel: () => `${shadow(76, 226, 90)}<path d="M76 190V224M44 224H108" stroke="#8fa6b8" stroke-width="10" stroke-linecap="round"/>${panel(0, 0, 152, 194, 0, 4, 6)}`,
  roof: ({ look }) => `<rect x="-8" y="-8" width="336" height="236" rx="10" fill="#12384a" opacity=".12"/><rect width="320" height="220" rx="6" fill="#dbe5ec"/><rect x="8" y="8" width="304" height="204" rx="4" fill="none" stroke="#a9bac8" stroke-width="4" stroke-dasharray="12 8"/>`
    + range(8).filter(i => look === "full" || ![2, 7].includes(i)).map(i => panel(22 + (i % 4) * 72, 24 + Math.floor(i / 4) * 96, 62, 78, 0, 3, 3)).join("")
    + (look === "full" ? "" : '<rect x="170" y="30" width="54" height="60" rx="8" fill="#a5b6c4"/><circle cx="197" cy="60" r="19" fill="#eef4f8"/><path d="M197 44v32M181 60h32" stroke="#8596a6" stroke-width="5"/><rect x="242" y="126" width="54" height="66" rx="6" fill="#c9e8f5" stroke="#fff" stroke-width="5"/>'),
  inverter: ({ tone }) => `<rect x="0" y="0" width="130" height="164" rx="14" fill="#f7fbff" stroke="#c4d3de" stroke-width="3"/><rect x="0" y="0" width="130" height="30" rx="14" fill="${tone}"/><rect x="0" y="16" width="130" height="14" fill="${tone}"/><rect x="20" y="46" width="90" height="42" rx="7" fill="#22384f"/><path d="M28 67q11-22 22 0t22 0t22 0" fill="none" stroke="#7de3b4" stroke-width="5" stroke-linecap="round"/><path d="M24 106v36M40 106v36M56 106v36M72 106v36M88 106v36M104 106v36" stroke="#c4d3de" stroke-width="7" stroke-linecap="round"/><path d="M38 164v26M92 164v26" stroke="#5b7285" stroke-width="8" stroke-linecap="round"/>`,
  meter: ({ tone }) => `<rect width="108" height="140" rx="16" fill="#f7fbff" stroke="#c4d3de" stroke-width="4"/><circle cx="54" cy="56" r="38" fill="#e6f0f6" stroke="${tone}" stroke-width="6"/><path d="M54 56L76 36" stroke="#e0674c" stroke-width="6" stroke-linecap="round"/><circle cx="54" cy="56" r="6" fill="${ink}"/><rect x="22" y="106" width="64" height="18" rx="4" fill="${ink}"/><path d="M32 115h8M50 115h8M68 115h8" stroke="#7de3b4" stroke-width="5"/>`,
  cabinet: () => `${shadow(68, 236, 92)}<rect width="136" height="230" rx="14" fill="#f7fbff"/><path d="M106 0h16a14 14 0 0 1 14 14v202a14 14 0 0 1-14 14h-16z" fill="#d5e2ec"/><path d="M14 0h108a14 14 0 0 1 14 14v10H0V14A14 14 0 0 1 14 0z" fill="#3fae7d"/><rect x="18" y="44" width="76" height="112" rx="12" fill="#e4eef5" stroke="#9db4c5" stroke-width="4"/><rect x="42" y="34" width="28" height="12" rx="4" fill="#9db4c5"/><rect x="25" y="75" width="62" height="73" rx="7" fill="#3fae7d"/><path d="M60 74L38 108h16l-6 28 26-38H57z" fill="#fff"/><path d="M20 176h72M20 190h72M20 204h72" stroke="#b9cad8" stroke-width="6" stroke-linecap="round"/><path d="M116 96v34" stroke="#8fa6b8" stroke-width="7" stroke-linecap="round"/>`,
  battery: ({ tone }) => `<rect x="36" y="-12" width="38" height="16" rx="5" fill="#9db4c5"/><rect width="110" height="160" rx="16" fill="#eef5fa" stroke="#9db4c5" stroke-width="6"/><rect x="14" y="56" width="82" height="90" rx="9" fill="${tone}"/>${bolt(55, 98, 1.5, "#fff")}`,
  charger: ({ tone }) => `${shadow(46, 212, 66)}<rect width="92" height="208" rx="14" fill="#f7fbff"/><path d="M14 0h64a14 14 0 0 1 14 14v22H0V14A14 14 0 0 1 14 0z" fill="${tone}"/><rect x="16" y="50" width="60" height="44" rx="6" fill="${ink}"/>${bolt(46, 72, .9)}<path d="M92 90Q136 96 128 150T150 190" fill="none" stroke="#3d5266" stroke-width="8" stroke-linecap="round"/><path d="M20 116h52M20 130h52" stroke="#c4d3de" stroke-width="6" stroke-linecap="round"/>`,
  car: ({ tone }) => `${shadow(120, 96, 130)}<path d="M8 82Q0 48 40 44L74 12Q84 4 100 4H152Q168 4 178 16L200 44Q238 48 236 82Z" fill="${tone}"/><path d="M62 44L86 18Q92 14 100 14H116V44Z" fill="#d6eefa"/><path d="M128 14H150Q160 14 166 22L184 44H128Z" fill="#d6eefa"/><path d="M8 72H236V84H8Z" fill="#000" opacity=".1"/><circle cx="60" cy="84" r="22" fill="#2a3b4c"/><circle cx="60" cy="84" r="9" fill="#dfe9f1"/><circle cx="186" cy="84" r="22" fill="#2a3b4c"/><circle cx="186" cy="84" r="9" fill="#dfe9f1"/><path d="M12 58h16" stroke="#ffe39a" stroke-width="7" stroke-linecap="round"/>`,
  turbine: () => `${shadow(0, 300, 60)}<path d="M-6 0L-11 300H11L6 0Z" fill="#f7fbff"/><path d="M1 0L3 300H11L6 0Z" fill="#cfdde7"/>${range(3).map(i => `<path transform="rotate(${i * 120 + 14})" d="M0 0Q20-44 5-150Q-9-60 0 0Z" fill="#fff" stroke="#c4d3de" stroke-width="2.5"/>`).join("")}<circle r="11" fill="#9db4c5"/>`,
  pylon: () => `${shadow(60, 250, 74)}<path d="M20 248L52 40V0H68V40L100 248M4 64H116M14 104H106M44 104L82 160L34 200L94 248M76 104L38 160L86 200L26 248" fill="none" stroke="#7d93a6" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/><path d="M4 64v16M116 64v16M14 104v14M106 104v14" stroke="#e0674c" stroke-width="7" stroke-linecap="round"/>`,
  transformer: () => `${shadow(80, 154, 100)}<path d="M34 40V6M80 40V6M126 40V6" stroke="#c9713f" stroke-width="12" stroke-linecap="round"/><rect y="38" width="160" height="112" rx="10" fill="#8ea6b8"/><path d="M20 58v72M42 58v72M64 58v72M96 58v72M118 58v72M140 58v72" stroke="#6f8a9e" stroke-width="9" stroke-linecap="round"/>${bolt(80, 94, 1.1)}`,
  switchgear: ({ tone }) => `${shadow(100, 176, 120)}${range(3).map(i => `<rect x="${i * 68}" width="64" height="172" rx="6" fill="#eef3f7" stroke="#c4d3de" stroke-width="3"/><rect x="${i * 68}" width="64" height="16" rx="6" fill="${tone}"/><circle cx="${i * 68 + 22}" cy="40" r="7" fill="#e0674c"/><circle cx="${i * 68 + 42}" cy="40" r="7" fill="#3fae7d"/><rect x="${i * 68 + 14}" y="62" width="36" height="22" rx="4" fill="${ink}"/><path d="M${i * 68 + 48} 106v26" stroke="#8fa6b8" stroke-width="6" stroke-linecap="round"/>`).join("")}`,
  paper: ({ tone }) => `<rect x="8" y="10" width="150" height="196" rx="10" fill="#12384a" opacity=".12"/><rect width="150" height="196" rx="10" fill="#fff"/><rect x="18" y="20" width="84" height="14" rx="7" fill="${tone}"/>${range(4).map(i => `<rect x="18" y="${56 + i * 32}" width="16" height="16" rx="4" fill="#dff1e9"/><path d="M${21 + 0} ${64 + i * 32}l4 5 7-9" fill="none" stroke="#2f9e78" stroke-width="3.4"/><path d="M44 ${64 + i * 32}h${[84, 62, 76, 50][i]}" stroke="#c4d3de" stroke-width="7" stroke-linecap="round"/>`).join("")}`,
  chart: ({ tone }) => `<rect width="190" height="140" rx="14" fill="#fff"/><path d="M22 116H170" stroke="#8ea6b8" stroke-width="4" stroke-linecap="round"/>${[40, 62, 82, 54].map((h, i) => `<rect x="${32 + i * 34}" y="${114 - h}" width="22" height="${h}" rx="5" fill="${i === 2 ? "#ffc94d" : tone}"/>`).join("")}`,
  phone: ({ tone }) => `<rect width="104" height="190" rx="18" fill="${ink}"/><rect x="8" y="14" width="88" height="160" rx="8" fill="#eef7fb"/><rect x="18" y="26" width="50" height="10" rx="5" fill="${tone}"/><path d="M16 98Q34 96 42 72T68 60T90 92V104H16Z" fill="#ffe7a6"/><path d="M16 98Q34 96 42 72T68 60T90 92" fill="none" stroke="#f3a81c" stroke-width="5"/><path d="M18 124h66M18 140h44" stroke="#c4d3de" stroke-width="7" stroke-linecap="round"/>`,
  coins: () => [[0, 60, 4], [58, 60, 6], [116, 60, 9]].map(([x, y, n]) => range(n!).map(i => `<ellipse cx="${x! + 26}" cy="${y! - i * 13 + 40}" rx="27" ry="10" fill="#ffc94d" stroke="#e5a52a" stroke-width="3"/>`).join("")).join(""),
  scale: () => '<path d="M100 10V170M60 172H140M18 42Q100 6 182 42" fill="none" stroke="#8a6248" stroke-width="9" stroke-linecap="round"/><path d="M18 42L-8 100H44ZM182 42L156 100H208Z" fill="none" stroke="#b08a6c" stroke-width="4"/><path d="M-12 100H48Q42 126 18 126T-12 100ZM152 100H212Q206 126 182 126T152 100Z" fill="#ffc94d"/>',
  lamp: ({ look }) => `<path d="M0-40V-6" stroke="#5b7285" stroke-width="5"/><path d="M-34 14Q-30-10 0-10T34 14Z" fill="#5b7285"/><circle cy="18" r="13" fill="${look === "off" ? "#c4d3de" : "#ffdf86"}"/>${look === "off" ? "" : '<path d="M-34 20L-74 120H74L34 20Z" fill="#ffe9a8" opacity=".4"/>'}`,
  shade: () => '<path d="M0 0L200 40L150 130L-60 80Z" fill="#14304f" opacity=".34"/>',
  sign: ({ tone }) => `<path d="M60 90V170" stroke="#8a6248" stroke-width="10" stroke-linecap="round"/><rect width="120" height="92" rx="12" fill="${tone}"/><path d="M60 20v32" stroke="#fff" stroke-width="10" stroke-linecap="round"/><circle cx="60" cy="70" r="6" fill="#fff"/>`,
  boxes: () => '<rect x="0" y="50" width="76" height="64" rx="5" fill="#d9a873"/><path d="M28 50h20v22H28z" fill="#f0d2ab"/><rect x="82" y="50" width="76" height="64" rx="5" fill="#c99762"/><path d="M110 50h20v22h-20z" fill="#e8c69a"/><rect x="42" y="-16" width="76" height="64" rx="5" fill="#e3b685"/><path d="M70-16h20V6H70z" fill="#f6dfc0"/>',
  person: ({ tone, look }) => {
    const [style = "short", ...extra] = look.split("-");
    const skin = "#f8c9a4", down = extra.includes("down");
    const arm = down
      ? `<path d="M56 108Q82 140 66 184" stroke="${tone}" stroke-width="26" stroke-linecap="round" fill="none"/><circle cx="64" cy="196" r="14" fill="${skin}"/>`
      : `<path d="M54 104Q96 92 100 40" stroke="${tone}" stroke-width="27" stroke-linecap="round" fill="none"/><circle cx="101" cy="26" r="15" fill="${skin}"/><path d="M103 16L110-6" stroke="${skin}" stroke-width="9" stroke-linecap="round"/>`;
    return `${style === "long" ? longHair : ""}${arm}<path d="M-62 206V112C-62 78-34 66 0 66C34 66 62 78 62 112V206Z" fill="${tone}"/><path d="M-18 66L0 90L18 66Z" fill="#fff"/><rect x="-13" y="36" width="26" height="36" rx="12" fill="#e9b188"/>`
      + `<g fill="none" stroke-width="26" stroke-linecap="round"><path d="M-56 108Q-82 140-66 184" stroke="${tone}"/><path d="M-56 108Q-82 140-66 184" stroke="#000" opacity=".07"/></g><circle cx="-64" cy="196" r="14" fill="${skin}"/><circle cx="-40" cy="4" r="9" fill="${skin}"/><circle cx="40" cy="4" r="9" fill="${skin}"/><ellipse rx="40" ry="44" fill="${skin}"/>${style === "long" ? hair.short : hair[style] ?? hair.short}`
      + `<circle cx="-14" cy="4" r="4.6" fill="${ink}"/><circle cx="16" cy="4" r="4.6" fill="${ink}"/><path d="M-21-9q7-6 14-1M9-10q7-5 14 1" stroke="#5b4438" stroke-width="3.4" fill="none" stroke-linecap="round"/><ellipse cx="-24" cy="17" rx="7" ry="5" fill="#f2795a" opacity=".35"/><ellipse cx="26" cy="17" rx="7" ry="5" fill="#f2795a" opacity=".35"/><path d="M-9 21Q1 31 12 20" stroke="#a8492f" stroke-width="4" fill="none" stroke-linecap="round"/>${extra.includes("glasses") ? glasses : ""}`;
  },
};

const ground = (far: string, near: string, front: string, last: string) => `<path d="M0 600Q120 510 260 580T560 550L600 556V900H0Z" fill="${far}"/><path d="M0 640Q180 570 330 630T560 610L600 604V900H0Z" fill="${near}"/><path d="M0 712Q290 690 600 716V900H0Z" fill="${front}"/><path d="M0 760Q300 738 600 768V900H0Z" fill="${last}"/>`;
const gradient = (id: string, top: string, bottom: string, stop = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="${stop}" stop-color="${bottom}"/></linearGradient>`;
const full = (id: string) => `<rect width="584" height="900" fill="url(#${id})"/>`;
/** `dark` tells which skies need a light title. */
export const skies: Record<string, { dark: boolean; draw: (id: string) => string }> = {
  day: { dark: false, draw: id => `<defs>${gradient(id, "#aedcf5", "#e8f6f3", .62)}</defs>${full(id)}${ground("#bfe3cf", "#9fd3b6", "#7cc4a0", "#62b48d")}` },
  dusk: { dark: false, draw: id => `<defs>${gradient(id, "#ffd9a8", "#fff2dc", .62)}</defs>${full(id)}${ground("#cfdcae", "#b4cf9c", "#93bd86", "#79ab74")}` },
  night: { dark: true, draw: id => `<defs>${gradient(id, "#274a86", "#6f97cc")}</defs>${full(id)}${ground("#5c8ba0", "#4e8390", "#467d7f", "#3a6e6d")}` },
  split: { dark: true, draw: id => `<defs>${gradient(id, "#274a86", "#6f97cc")}${gradient(id + "b", "#9fd6f3", "#eaf7f4")}</defs>${full(id)}<path d="M330 200L584 170V900H250Z" fill="url(#${id}b)"/><path d="M0 640Q290 600 584 640V900H0Z" fill="#6fae9a"/><path d="M0 720Q290 690 584 724V900H0Z" fill="#57987f"/>` },
  room: { dark: false, draw: id => `<defs>${gradient(id, "#e3f1f7", "#f8fbf5")}</defs>${full(id)}<path d="M0 690H584V900H0Z" fill="#d9c3a5"/><path d="M0 690H584V704H0Z" fill="#c4aa88"/><rect x="0" y="236" width="584" height="4" fill="#cfe2ea"/>` },
};

/** An item that names an unknown drawing is left out, so newer articles still open in an older application. */
export function draw(art: string, x: number, y: number, s: number, tone: Tone, look: string) {
  const make = Object.hasOwn(drawings, art) ? drawings[art] : undefined;
  return make ? place(x, y, s, make({ tone: tones[tone] ?? tones.blue, look })) : "";
}
export function arrow(x: number, y: number, dx: number, dy: number, tone: Tone) {
  const color = tones[tone] ?? tones.yellow, bend = Math.max(26, Math.abs(dx) * .2), angle = Math.atan2(dy + bend * 1.6, dx) * 180 / Math.PI;
  return `<path d="M${x} ${y}Q${x + dx / 2} ${y + dy / 2 - bend * 1.4} ${x + dx} ${y + dy}" stroke="${color}" stroke-width="9" fill="none" stroke-dasharray="4 20" stroke-linecap="round"/><path transform="translate(${x + dx} ${y + dy}) rotate(${angle.toFixed(1)})" d="M-16-14L2 0L-16 14" stroke="${color}" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
}
