export type DiscoveryNode = {
  id: string;
  title: string;
  domain: "工程" | "数学" | "物理" | "化学" | "自然" | "生物" | "科技";
  anchors: string[];
  idea: string;
  scene: string;
  words: string[];
  related: { id: string; bridge: string }[];
  source: { name: string; url: string; checkedOn: string; publishedOn?: string };
  /** Conservative evidence of an explanation, not a word merely mentioned. */
  explanationSignals: RegExp[];
};

const CHECKED_ON = "2026-11-15";
const source = (name: string, url: string, publishedOn?: string) => ({
  name, url, checkedOn: CHECKED_ON, ...(publishedOn ? { publishedOn } : {})
});

// These are optional, sourced starting points. They are not a subject syllabus
// and do not limit what a child may ask about.
export const DISCOVERIES: DiscoveryNode[] = [
  {
    id: "engineering.stable-towers", title: "积木塔为什么容易倒", domain: "工程",
    anchors: ["build", "building", "house", "tower", "block", "blocks", "castle", "积木", "房子", "建造", "搭建", "高塔", "倒塌"],
    idea: "For an ordinary stack of blocks, making the base wider relative to its height generally makes tipping less likely. This is not a guarantee for every structure.",
    scene: "Imagine two tiny block towers. One is tall and wobbly. Give it a wider bottom: wobble, wobble ... steady! Compare one change at a time.",
    words: ["wide", "steady"],
    related: [
      { id: "physics.gravity", bridge: "When the tower tips, follow a falling block to Earth's pull." },
      { id: "math.equal-groups", bridge: "Count how many blocks are in each row of the tower." },
      { id: "math.patterns", bridge: "Decorate the same tower with a repeating color pattern." }
    ],
    source: source("PBS LearningMedia · Stable or Not Stable", "https://static.pbslearningmedia.org/media/media_files/5b03618f-2c39-4949-b843-d97097e19452/616dec95-004c-47f8-901e-b712baa8f028.pdf"),
    explanationSignals: [/\b(?:wider?|broad)\s+(?:base|bottom)\b.*\b(?:stable|steady|tip|fall)/i, /\b(?:base|bottom)\b.*\b(?:wider?|broad)\b.*\b(?:stable|steady|tip|fall)/i]
  },
  {
    id: "math.equal-groups", title: "把数量放进相同的小组", domain: "数学",
    anchors: ["count", "counting", "number", "row", "rows", "group", "groups", "two", "three", "数量", "数数", "几个", "一排", "分组"],
    idea: "Three groups with two objects each have six objects altogether: 2 + 2 + 2 = 6. Start with counting; multiplication notation is optional.",
    scene: "Imagine three little windows in a block house, with two flowers at each window. Count together: two, four, six. Keep it a story, not a timed sum.",
    words: ["each", "altogether"],
    related: [
      { id: "math.patterns", bridge: "The same group can be repeated as part of a pattern." },
      { id: "engineering.stable-towers", bridge: "Use the groups to plan rows of blocks for a house." }
    ],
    source: source("NRICH · Building Patterns", "https://nrich.maths.org/building-patterns"),
    explanationSignals: [/\b(?:two|2)\s*(?:,|\+|plus)\s*(?:two|2)\s*(?:,|\+|plus)\s*(?:two|2)\b.*\b(?:six|6)\b/i, /\bthree (?:groups|rows)\b.*\btwo\b.*\bsix\b/i]
  },
  {
    id: "math.patterns", title: "找到会重复的小规律", domain: "数学",
    anchors: ["pattern", "repeat", "repeating", "stripe", "stripes", "colors", "colours", "规律", "重复", "条纹", "颜色"],
    idea: "A repeating pattern repeats a unit in the same order. Red-blue-red-blue repeats the two-color unit red-blue.",
    scene: "Make a pretend striped scarf for a favorite animal: red, blue, red, blue. Emma can playfully put the wrong color next and let the child react.",
    words: ["pattern", "again"],
    related: [
      { id: "math.equal-groups", bridge: "Count each repeated pair as a little group." },
      { id: "technology.robot-vision", bridge: "Compare a pattern we notice with a camera collecting information for a robot; do not claim every robot understands patterns." }
    ],
    source: source("NRICH · Repeating Patterns · Ages 5–7", "https://nrich.maths.org/problems/repeating-patterns"),
    explanationSignals: [/\b(?:pattern|repeat|repeats|repeating)\b.*\b(?:again|order|red|blue|unit)/i, /\bred[,\s]+blue[,\s]+red[,\s]+blue\b/i]
  },
  {
    id: "physics.gravity", title: "东西为什么往地上落", domain: "物理",
    anchors: ["gravity", "fall", "falling", "drop", "jump", "earth", "moon", "重力", "掉下", "落下", "跳起来", "地球", "月球"],
    idea: "Earth's gravity pulls objects toward Earth. Gravity also exists in space; floating astronauts are not evidence that space has no gravity.",
    scene: "Imagine a block slipping off a tiny tower: down it goes! Give Earth's pull its name, gravity. Let the child describe up and down or invent the next scene.",
    words: ["gravity", "pull"],
    related: [
      { id: "engineering.stable-towers", bridge: "Return to the tower and try a wider base." },
      { id: "technology.robot-vision", bridge: "Travel in imagination to a robot exploring another world; distinguish the story from real mission facts." },
      { id: "nature.water-cycle", bridge: "Follow a falling raindrop back into water on the ground." }
    ],
    source: source("NASA Space Place · What Is Gravity?", "https://spaceplace.nasa.gov/what-is-gravity/en/"),
    explanationSignals: [/\bgravity\b.*\b(?:pull|pulls|pulling|fall|falling)\b/i, /\bearth\b.*\bpulls?\b.*\b(?:down|objects?|us|things)\b/i]
  },
  {
    id: "physics.friction", title: "鞋子和轮子怎样抓住地面", domain: "物理",
    anchors: ["friction", "slide", "sliding", "slip", "running", "wheel", "wheels", "shoe", "shoes", "摩擦", "打滑", "鞋子", "轮子", "跑步"],
    idea: "Friction between touching surfaces resists their relative sliding. It can help a shoe grip the ground as well as slow a sliding object.",
    scene: "Pretend a toy car is sliding and gently slowing. Tell one tiny story about grip and sliding. Do not turn this into a real slippery-floor experiment.",
    words: ["grip", "slide"],
    related: [
      { id: "technology.robot-vision", bridge: "A robot needs both wheels that grip and information about obstacles." },
      { id: "engineering.stable-towers", bridge: "Different surfaces can affect whether a block slides or a tower tips." }
    ],
    source: source("American Physical Society · Friction Fun", "https://www.aps.org/learning-resources/friction-fun"),
    explanationSignals: [/\bfriction\b.*\b(?:slow|slows|sliding|slide|grip|resist)/i, /\b(?:shoe|shoes)\b.*\bgrip\b.*\b(?:ground|floor)/i]
  },
  {
    id: "chemistry.dissolving", title: "盐进水里以后去了哪里", domain: "化学",
    anchors: ["salt", "sugar", "dissolve", "dissolving", "mix", "盐", "糖", "溶解", "混合"],
    idea: "Dissolved salt remains in the water as particles too small to see separately. Dissolving is different from melting, and not every material dissolves in water.",
    scene: "Imagine tiny grains of salt spreading through a clear cup of water. It looks clear, but the salt has not vanished. Use an imagined observation; do not ask the child to taste mixtures.",
    words: ["dissolve", "tiny"],
    related: [
      { id: "nature.water-cycle", bridge: "Follow what water does when it evaporates; dissolved salt is left behind." },
      { id: "biology.fish-gills", bridge: "Water can also contain dissolved oxygen that a fish's gills take in." }
    ],
    source: source("American Chemical Society · Why Does Water Dissolve Salt?", "https://www.acs.org/middleschoolchemistry/lessonplans/chapter5/lesson3.html"),
    explanationSignals: [/\b(?:salt|sugar)\b.*\bdissolv\w*\b.*\b(?:still|remain|tiny|particle|spread)\b/i, /\bdissolv\w*\b.*\b(?:salt|sugar)\b.*\b(?:still|remain|tiny|particle|spread)\b/i]
  },
  {
    id: "nature.water-cycle", title: "一滴水的旅行", domain: "自然",
    anchors: ["rain", "cloud", "clouds", "puddle", "evaporate", "evaporation", "water cycle", "雨", "云", "水坑", "蒸发", "水循环"],
    idea: "Liquid water can evaporate into water vapor, an invisible gas. Cooling water vapor can condense into tiny droplets in clouds. The visible white part of a cloud is not invisible water vapor.",
    scene: "Follow one pretend raindrop from a puddle into the air and back toward a cloud. Introduce only one step now and leave another step for a later conversation.",
    words: ["droplet", "evaporate"],
    related: [
      { id: "chemistry.dissolving", bridge: "Ask what stays behind when salty water evaporates." },
      { id: "physics.gravity", bridge: "Connect a falling raindrop with Earth's pull." },
      { id: "biology.fish-gills", bridge: "Follow clean water into a fish's river habitat." }
    ],
    source: source("NASA Science · What Is the Water Cycle?", "https://science.nasa.gov/kids/earth/what-is-the-water-cycle/"),
    explanationSignals: [/\bwater\b.*\bevaporat\w*\b/i, /\b(?:water vapor|vapour)\b.*\b(?:cool|condens|droplet)\w*\b/i]
  },
  {
    id: "biology.fish-gills", title: "鱼在水里怎样呼吸", domain: "生物",
    anchors: ["fish", "fishes", "gills", "breathe", "oxygen", "aquarium", "鱼", "鳃", "呼吸", "氧气", "鱼缸"],
    idea: "Fish gills take in oxygen dissolved in water. A fish does not split water molecules to make oxygen. Do not imply all animals in water breathe with gills.",
    scene: "Join a tiny pretend fish swimming past a plant. Explain that the fish takes oxygen from water through its gills. The child can speak as the fish while Emma tells the next little part.",
    words: ["gills", "breathe"],
    related: [
      { id: "chemistry.dissolving", bridge: "Connect oxygen in water to the idea that a substance can be present without being visible." },
      { id: "nature.water-cycle", bridge: "Follow the water from the river toward rain and clouds." }
    ],
    source: source("U.S. National Park Service · Breathing Underwater", "https://www.nps.gov/articles/blue-in-the-face-breathing-underwater.htm"),
    explanationSignals: [/\bgills?\b.*\b(?:oxygen|breathe|breathing)\b/i, /\bfish\b.*\b(?:oxygen|breath\w*)\b.*\bwater\b/i]
  },
  {
    id: "technology.robot-vision", title: "机器人怎样看路", domain: "科技",
    anchors: ["robot", "robots", "rover", "camera", "sensor", "mars", "机器人", "摄像头", "传感器", "火星", "探测车"],
    idea: "Some robots, including Mars rovers, use cameras and computer processing to detect obstacles and choose a route. Cameras provide information; they do not make a robot a person.",
    scene: "Imagine a tiny robot rolling toward a rock: stop, look, turn! Give a simple explanation of its camera and instructions. Let the child become the friendly robot in the next small scene.",
    words: ["camera", "avoid"],
    related: [
      { id: "physics.friction", bridge: "Its wheels must grip the ground to follow its route." },
      { id: "math.patterns", bridge: "Notice repeated shapes in a pretend camera picture." },
      { id: "physics.gravity", bridge: "Connect an exploring robot with different worlds and gravity, without claiming current mission news." }
    ],
    source: source("NASA/JPL · Perseverance Autonomous Navigation", "https://www.nasa.gov/missions/mars-2020-perseverance/perseverance-rover/nasas-self-driving-perseverance-mars-rover-takes-the-wheel/", "2021-07-01"),
    explanationSignals: [/\b(?:robot|rover)\w*\b.*\b(?:camera|sensor)\w*\b.*\b(?:see|detect|avoid|information|rock|obstacle|route|picture)\w*\b/i, /\bcameras?\b.*\b(?:robot|rover)\w*\b.*\b(?:avoid|detect|route|obstacle)\w*\b/i]
  }
];

function anchorMatch(text: string, anchor: string) {
  if (/[\p{Script=Han}]/u.test(anchor)) return text.includes(anchor);
  return new RegExp(`\\b${anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
}

export function selectDiscoveries(query: string, options: { discussedIds?: string[]; limit?: number } = {}) {
  if (!query.trim()) return [];
  const discussed = new Set(options.discussedIds ?? []);
  return DISCOVERIES.map(node => ({
    node, score: node.anchors.filter(anchor => anchorMatch(query, anchor)).length
  })).filter(item => item.score > 0).sort((a, b) =>
    b.score - a.score || Number(discussed.has(a.node.id)) - Number(discussed.has(b.node.id))
  ).slice(0, options.limit ?? 2).map(item => item.node);
}

export function discoveryPrompt(nodes: DiscoveryNode[]) {
  if (!nodes.length) return "";
  return `OPTIONAL CONNECTED DISCOVERIES (source-backed background, not a script):
${JSON.stringify(nodes.map(node => ({
    id: node.id, idea: node.idea, scene: node.scene, usefulWords: node.words,
    onePossibleBridge: node.related.map(edge => ({
      to: DISCOVERIES.find(item => item.id === edge.id)?.title, connection: edge.bridge
    })),
    source: node.source
  })))}
Choose at most one relevant idea at a time. These are starting points, not the
only subjects you can discuss. Briefly answer the child's question, then weave
today's active expression into that scene. These facts serve the learning focus;
they do not replace it or authorize endless new topics. During a Chinese-to-English
expression bridge, defer adding new facts. Connect an old interest when relevant
and leave the next knowledge bridge for another natural opportunity.
Keep subject labels and lesson machinery out of the child's flow; give sources
in simple language if the child or parent asks where an idea comes from.
Historical publication dates and source-check dates do not make an item current
news. No live news lookup is available here. Do not invent "today's", "latest" or
newly discovered facts. When a current detail needs checking, say so briefly and
explore the underlying idea you can explain reliably.`;
}

export type DiscoveryDiscussion = {
  id: string;
  title: string;
  domain: DiscoveryNode["domain"];
  evidence: { turnId: string; quote: string; at: string }[];
  connections: { id: string; title: string }[];
  source: DiscoveryNode["source"];
};

/** Only actual, completed teacher utterances count as an introduced idea. */
export function discussedDiscoveries(turns: {
  id: string; speaker: string; text: string; at: string; interrupted?: boolean;
}[]): DiscoveryDiscussion[] {
  return DISCOVERIES.flatMap(node => {
    const evidence = turns.filter(turn => turn.speaker === "Emma" && !turn.interrupted &&
      node.explanationSignals.some(signal => signal.test(turn.text
        .split(/(?<=[.!?])\s+/).filter(sentence => !sentence.trim().endsWith("?")).join(" ")))
    ).map(turn => ({ turnId: turn.id, quote: turn.text, at: turn.at }));
    if (!evidence.length) return [];
    return [{
      id: node.id, title: node.title, domain: node.domain, evidence,
      connections: node.related.map(edge => ({
        id: edge.id, title: DISCOVERIES.find(item => item.id === edge.id)!.title
      })),
      source: node.source
    }];
  });
}
