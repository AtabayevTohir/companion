/* Original tutor mascot: a small green dinosaur with a pencil. Expressions are switched with mascot.set(state).
   To use your own licensed artwork instead, replace svgMarkup() (or set MASCOT.image to an image URL). */
export const MASCOT = { name: "Dino", image: "" };

const STATES = ["idle", "thinking", "teaching", "listening", "happy", "confused", "celebrating", "error"];

function svgMarkup() {
  return `
<svg viewBox="0 0 120 120" class="dino" aria-hidden="true">
  <g class="dino-body">
    <path class="spikes" d="M30 40 l-9 -3 6 9 M26 56 l-10 0 8 7 M28 72 l-9 4 10 3" />
    <path class="tail" d="M30 88 C14 92 8 84 6 76 C14 82 22 82 32 78 Z"/>
    <path class="skin" d="M60 14 C86 14 100 34 100 58 C100 70 96 80 92 86 C96 98 90 108 78 108 L44 108 C32 108 26 98 30 88 C24 78 22 68 22 58 C22 32 36 14 60 14 Z"/>
    <path class="belly" d="M44 74 C44 66 50 62 60 62 C70 62 76 66 76 74 C76 90 70 102 60 102 C50 102 44 90 44 74 Z"/>
    <path class="belly-line" d="M50 76 H70 M49 84 H71 M51 92 H69"/>
    <g class="eyes">
      <g class="eye"><ellipse cx="48" cy="44" rx="7.5" ry="9"/><circle class="shine" cx="50.5" cy="40.5" r="2.6"/></g>
      <g class="eye"><ellipse cx="74" cy="44" rx="7.5" ry="9"/><circle class="shine" cx="76.5" cy="40.5" r="2.6"/></g>
    </g>
    <path class="brow" d="M40 31 Q48 27 55 31 M67 31 Q74 27 82 31"/>
    <ellipse class="cheek" cx="39" cy="56" rx="5" ry="3"/><ellipse class="cheek" cx="83" cy="56" rx="5" ry="3"/>
    <path class="mouth" d="M53 57 Q61 64 69 57"/>
    <g class="arm"><path class="skin" d="M90 70 C100 66 106 60 108 54 C110 50 104 48 102 52 C98 58 94 62 88 64 Z"/>
      <g class="pencil"><rect x="100" y="34" width="6" height="22" rx="1.5" transform="rotate(20 103 45)"/><path d="M108.6 53.4 L106 60 L103 55.5 Z"/></g></g>
  </g>
  <g class="fx">
    <circle class="t1" cx="96" cy="18" r="3.5"/><circle class="t2" cx="106" cy="10" r="2.6"/><circle class="t3" cx="113" cy="3" r="1.8"/>
    <text class="q" x="96" y="26">?</text><text class="star s1" x="8" y="22">✦</text><text class="star s2" x="100" y="18">✦</text><text class="star s3" x="16" y="104">✦</text>
  </g>
</svg>`;
}

export function createMascot(size = 56) {
  const el = document.createElement("div");
  el.className = "mascot state-idle";
  el.style.setProperty("--m", size + "px");
  el.innerHTML = MASCOT.image ? `<img src="${MASCOT.image}" alt="">` : svgMarkup();
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", MASCOT.name);
  let timer = null;
  return {
    el,
    set(state, ms = 0) {
      if (!STATES.includes(state)) state = "idle";
      STATES.forEach(s => el.classList.remove("state-" + s));
      el.classList.add("state-" + state);
      clearTimeout(timer);
      if (ms) timer = setTimeout(() => this.set("idle"), ms);
    },
  };
}
