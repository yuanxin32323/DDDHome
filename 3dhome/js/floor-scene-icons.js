// Only local paths enter SVG markup. HA names and IDs are never interpolated.
const paths = {
  home: 'M3 10.5 12 3l9 7.5M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5M9.5 21v-6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6M16.5 3.5H19V6',
  door: 'M12 21H4V3h8l4 2v3m0 8v3l-4 2V3m-4 9h.1M14 12h8m-3-3 3 3-3 3',
  movie: 'M3 6 20 2l1 5-18 4zM3 11v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9M7 5l3.5 4M13.5 3.5l3.5 4M10.5 13v5l4-2.5z',
  cup: 'M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10h2a3 3 0 0 1 0 6h-2M7 6c1-1-1-2 0-3M11 6c1-1-1-2 0-3M15 6c1-1-1-2 0-3M3 21h16',
  moon: 'M20 15a9 9 0 0 1-11-12 9.25 9.25 0 1 0 11 12ZM16 3v6m-3-3h6m2 3v3m-1.5-1.5h3',
  plus: 'M12 5v14M5 12h14', right: 'm9 6 6 6-6 6',
  up: 'm6 15 6-6 6 6', down: 'm6 9 6 6 6-6', check: 'm4 12 5 5L20 6',
  grip: 'M9 6h.05M15 6h.05M9 12h.05M15 12h.05M9 18h.05M15 18h.05',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  controls: 'M3 6h4m4 0h10M3 18h10m4 0h4M11 6a2 2 0 1 0-4 0 2 2 0 1 0 4 0m6 12a2 2 0 1 0-4 0 2 2 0 1 0 4 0',
  stars: 'M10 3c1 7 2 8 8 9-6 1-7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-9ZM19 2v6m-3-3h6',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  sun: 'M4 17h16M7 17a5 5 0 1 1 10 0M12 4v4M4 8l2 2m14-2-2 2M2 13h2m16 0h2M8 21h8',
};

const artwork = {
  home: 'M10 54 49 19l12 11L80 9l36 32M20 46v11m34-27 26-21 26 24v22M72 52V35h15v17M39 45v-9h9v9zM83 8V2h9v16',
  door: 'M105 58H57V9h38v48m-35-2 24-8V2L59 9M76 28h1M89 28h31m-10-10 10 10-10 10M29 20h18M20 30h26M35 40h12',
  movie: 'M43 14h75v38H43zM43 21h75M43 45h75M62 14v7m12-7v7m12-7v7m12-7v7M62 45v7m12-7v7m12-7v7m12-7v7M74 26v14l12-7z',
  cup: 'M48 28h50v6c0 29-50 29-50 0zM98 30h4c14 0 9 17-8 16M35 56h77M62 22c9-9-7-9 2-20M73 22c9-9-7-9 2-20M84 22c9-9-7-9 2-20',
  moon: 'M92 1a19 19 0 0 0 17 24A18 18 0 0 1 92 1ZM20 57 63 30l19 15 13-8 21 10M38 56l14-8m4-36v9m-4.5-4.5h9M76 24v5m-2.5-2.5h5M67 3v6m-3-3h6',
};

export function sceneMark(name, tag) {
  const text = name + ' ' + (tag.entityId || tag.demoScene || '');
  if (/离家|出门|外出|away|leave/i.test(text)) return 'door';
  if (/回家|到家|归家|迎宾|welcome|arrive|home/i.test(text)) return 'home';
  if (/影院|观影|电影|电视|影音|movie|cinema|theater/i.test(text)) return 'movie';
  if (/茶|聚|餐|咖啡|用膳|dinner|coffee|tea_time/i.test(text)) return 'cup';
  if (/阅读|读书|学习|书房|办公|read|study/i.test(text)) return 'book';
  if (/起床|早安|晨|唤醒|wake|morning/i.test(text)) return 'sun';
  if (/晚安|睡|夜|休息|night|sleep/i.test(text)) return 'moon';
  return 'stars';
}

export function sceneIcon(mark, backdrop = false) {
  const transform = artwork[mark] ? 'rotate(-10 80 36) translate(8 -2)' : 'translate(46 -7) scale(3)';
  const template = backdrop
    ? `class="floor-scene-art" viewBox="0 0 114 64" preserveAspectRatio="xMaxYMid slice"`
    : 'viewBox="0 0 24 24"';
  const path = backdrop ? artwork[mark] || paths[mark] : paths[mark];
  return `<svg ${template} aria-hidden="true"><path${backdrop ? ' transform="' + transform + '"' : ''} d="${path}"/></svg>`;
}
