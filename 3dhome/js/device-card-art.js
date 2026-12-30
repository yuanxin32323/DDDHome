// Local SVG artwork: only static geometry is injected. Names and HA values
// are text nodes outside the drawing. Gradients are scoped to each panel.
const drawings = {};

drawings.light = `
  <path d="M150 -10V53" stroke="url(#@edge)" stroke-width="4"/>
  <rect x="139" y="32" width="22" height="40" rx="8" fill="url(#@metal)"/>
  <path d="M139 56H161" stroke="#ffdb9a" stroke-width="4"/>
  <g class="lamp-radiance">
    <ellipse cx="150" cy="141" rx="144" ry="106" fill="url(#@bloom)" opacity=".6"/>
    <path d="M87 125H213L280 202Q150 233 20 202Z" fill="url(#@tint)" opacity=".33"/>
    <ellipse cx="150" cy="200" rx="138" ry="18" fill="url(#@bloom)" opacity=".86"/>
  </g>
  <path d="M75 124Q81 63 150 62T225 124Z" fill="url(#@metal)" stroke="url(#@edge)"/>
  <path d="M87 101Q101 73 137 69" stroke="#e9f6ff" stroke-width="3" stroke-linecap="round" opacity=".41"/>
  <ellipse cx="150" cy="126" rx="76" ry="17" fill="#0d1926" stroke="#9eaec2" stroke-width="2"/>
  <ellipse cx="150" cy="126" rx="70" ry="13" fill="url(#@dark)"/>
  <rect class="lamp-bulb" x="133" y="117" width="34" height="32" rx="16" fill="url(#@shell)"/>
  <g class="lamp-radiance">
    <ellipse cx="150" cy="126" rx="72" ry="14" fill="currentColor"/>
    <ellipse cx="150" cy="135" rx="98" ry="59" fill="url(#@bloom)"/>
    <rect x="132" y="115" width="36" height="35" rx="18" fill="#fff9e8"/>
    <ellipse cx="150" cy="126" rx="74" ry="16" stroke="currentColor" stroke-width="2"/>
  </g>`;

drawings.ceiling = `
  <ellipse cx="150" cy="48" rx="88" ry="19" fill="#111e30"/>
  <path d="M43 68a107 26 0 0 1 214 0v29H43Z" fill="url(#@metal)" stroke="url(#@edge)"/>
  <ellipse cx="150" cy="95" rx="107" ry="28" fill="url(#@shell)"/>
  <ellipse cx="150" cy="98" rx="99" ry="23" class="lamp-bulb" fill="#acb8cd"/>
  <g class="lamp-radiance">
    <path d="M51 98h198l48 100H3Z" fill="url(#@tint)" opacity=".28"/>
    <ellipse cx="150" cy="112" rx="148" ry="99" fill="url(#@bloom)"/>
    <ellipse cx="150" cy="98" rx="102" ry="25" fill="currentColor"/>
    <ellipse cx="150" cy="98" rx="95" ry="21" fill="#fff" opacity=".46"/>
    <ellipse cx="150" cy="198" rx="123" ry="14" fill="url(#@bloom)" opacity=".55"/>
  </g>`;

drawings.spot = `
  <path d="M96 38a54 15 0 0 1 108 0v45H96Z" fill="url(#@metal)"/>
  <rect x="74" y="71" width="152" height="21" rx="9" fill="url(#@shell)"/>
  <ellipse cx="150" cy="92" rx="76" ry="22" fill="url(#@shell)"/>
  <ellipse cx="150" cy="92" rx="57" ry="16" fill="#142337"/>
  <ellipse cx="150" cy="89" rx="37" ry="9" fill="url(#@metal)"/>
  <g class="lamp-radiance">
    <path d="M115 90h70l44 108H71Z" fill="url(#@tint)" opacity=".52"/>
    <ellipse cx="150" cy="94" rx="84" ry="41" fill="url(#@bloom)"/>
    <ellipse cx="150" cy="90" rx="35" ry="9" fill="#fff9eb"/>
    <ellipse cx="150" cy="197" rx="90" ry="18" fill="url(#@bloom)"/>
  </g>`;

const ribbon = 'M42 145C50 208 230 178 234 123S67 48 67 103s189 21 187-39';
drawings.strip = `
  <path d="${ribbon}" stroke="#1c3048" stroke-width="23" transform="translate(0 6)"/>
  <path d="${ribbon}" stroke="url(#@shell)" stroke-width="17"/>
  <path d="${ribbon}" stroke="#526583" stroke-width="7" stroke-dasharray="5 9"/>
  <g class="lamp-radiance">
    <path d="${ribbon}" stroke="currentColor" stroke-width="31" opacity=".35" style="filter:blur(8px)"/>
    <path d="${ribbon}" stroke="currentColor" stroke-width="16"/>
    <path d="${ribbon}" stroke="#fff" stroke-width="6" stroke-dasharray="5 9"/>
  </g>`;

const loopFrame = 'M48 86H252V176H48Z';
drawings['loop-strip'] = `
  <path d="${loopFrame}" fill="none" stroke="#1c3048" stroke-width="23" stroke-linejoin="round" transform="translate(0 6)"/>
  <path d="${loopFrame}" fill="none" stroke="url(#@shell)" stroke-width="17" stroke-linejoin="round"/>
  <g class="lamp-radiance">
    <path d="${loopFrame}" fill="none" stroke="currentColor" stroke-width="31" stroke-linejoin="round" opacity=".35" style="filter:blur(8px)"/>
    <path d="${loopFrame}" fill="none" stroke="currentColor" stroke-width="16" stroke-linejoin="round"/>
    <path d="${loopFrame}" fill="none" stroke="#fff" stroke-width="6" stroke-dasharray="5 9" stroke-linejoin="round"/>
  </g>`;

drawings['table-lamp'] = `
  <ellipse cx="150" cy="184" rx="60" ry="12" fill="url(#@metal)"/>
  <ellipse cx="150" cy="178" rx="60" ry="12" fill="url(#@shell)"/>
  <rect x="144" y="82" width="12" height="98" rx="5" fill="url(#@shell)"/>
  <path d="M109 38Q150 24 191 38L220 109H80Z" fill="url(#@shell)"/>
  <ellipse cx="150" cy="109" rx="70" ry="13" fill="url(#@edge)"/>
  <ellipse cx="150" cy="110" rx="62" ry="9" fill="#fff1cf"/>
  <ellipse cx="150" cy="115" rx="88" ry="35" fill="url(#@bloom)" opacity="var(--lamp-glow)"/>`;

drawings['gas-water-heater'] = `
  <rect x="130" y="9" width="40" height="24" rx="5" fill="url(#@edge)"/>
  <rect x="90" y="21" width="120" height="166" rx="14" fill="url(#@shell)"/>
  <rect x="94" y="24" width="106" height="160" rx="12" fill="url(#@shell)"/>
  <rect x="118" y="47" width="59" height="20" rx="6" fill="url(#@dark)"/>
  <path d="M132 57h30" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
  <path d="M109 159h76" stroke="#687b8c" stroke-width="7" stroke-linecap="round"/>
  <circle cx="180" cy="159" r="3" fill="currentColor"/>`;

drawings['electric-water-heater'] = `
  <path d="M150 178v20" stroke="url(#@metal)" stroke-width="9" stroke-linecap="round"/>
  <rect x="42" y="66" width="216" height="112" rx="34" fill="url(#@shell)"/>
  <path d="M58 74q-8 48 0 96M242 74q8 48 0 96" stroke="#708699" stroke-width="2" opacity=".5"/>
  <rect x="123" y="132" width="54" height="23" rx="8" fill="url(#@dark)"/>
  <path d="M136 144h28" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>`;

drawings['vertical-water-heater'] = `
  <path d="M135 170v22m30-22v22" stroke="url(#@metal)" stroke-width="9" stroke-linecap="round"/>
  <rect x="118" y="14" width="64" height="160" rx="32" fill="url(#@shell)"/>
  <path d="M125 34q25 10 50 0M127 156q23 9 46 0" stroke="#708699" stroke-width="2" opacity=".5"/>
  <rect x="132" y="128" width="36" height="20" rx="7" fill="url(#@dark)"/>
  <path d="M141 138h18" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>`;

// A desk speaker: fabric-wrapped shell with the halo light ring on top. The
// ring group follows --lamp-glow so the card dims it together with power state,
// mirroring how the 3D effect layer starts and stops the colour cycle.
drawings['smart-speaker'] = `
  <rect x="106" y="52" width="88" height="140" rx="30" fill="url(#@metal)"/>
  <rect x="106" y="44" width="88" height="140" rx="29" fill="url(#@shell)" stroke="#ebf3ff"/>
  <path d="M118 70h64M118 84h64M118 98h64M118 112h64M118 126h64M118 140h64M118 154h64" stroke="#7e97b3" stroke-width="2.4" stroke-linecap="round" opacity=".45"/>
  <ellipse cx="150" cy="48" rx="44" ry="12" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <g class="lamp-radiance">
    <ellipse cx="150" cy="46" rx="38" ry="9.5" fill="none" stroke="currentColor" stroke-width="5" opacity=".9"/>
    <ellipse cx="150" cy="46" rx="27" ry="6.5" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2"/>
  </g>
  <path d="M138 168h24" stroke="#536b85" stroke-width="3" stroke-linecap="round"/>`;

drawings['coffee-machine'] = `
  <rect x="96" y="34" width="108" height="150" rx="18" fill="url(#@metal)"/>
  <rect x="96" y="26" width="108" height="150" rx="17" fill="url(#@shell)" stroke="#ebf3ff"/>
  <rect x="108" y="40" width="84" height="46" rx="10" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <circle cx="150" cy="63" r="15" fill="#0a1826" stroke="url(#@edge)" stroke-width="2"/>
  <path d="M150 52v11m8-7-8 7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
  <rect x="126" y="96" width="48" height="14" rx="6" fill="url(#@dark)"/>
  <path d="M150 110v14" stroke="url(#@metal)" stroke-width="7" stroke-linecap="round"/>
  <rect x="122" y="140" width="56" height="10" rx="4" fill="url(#@dark)"/>
  <path d="M138 128h24v12a12 12 0 0 1-24 0Z" fill="url(#@shell)" stroke="#7e97b3" stroke-width="2"/>
  <path class="lamp-radiance" d="M144 122q6-8 12 0" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round"/>
  <rect x="104" y="176" width="92" height="12" rx="5" fill="url(#@metal)"/>`;

drawings['monitor-tv'] = `
  <rect x="42" y="30" width="216" height="132" rx="12" fill="url(#@metal)"/>
  <rect x="42" y="24" width="216" height="130" rx="11" fill="url(#@shell)" stroke="#ebf3ff"/>
  <rect x="52" y="34" width="196" height="110" rx="6" fill="url(#@dark)"/>
  <path d="M60 42h180v94H60Z" fill="#0b1c2e"/>
  <path class="lamp-radiance" d="M74 122q30-52 62-30t44-26 46 20" stroke="currentColor" stroke-width="3.4" fill="none" stroke-linecap="round" opacity=".8"/>
  <path d="M138 156h24v22h-24Z" fill="url(#@metal)"/>
  <rect x="106" y="178" width="88" height="10" rx="5" fill="url(#@metal)"/>`;

drawings['robot-vacuum'] = `
  <ellipse cx="150" cy="150" rx="98" ry="34" fill="url(#@shadow)" opacity=".6"/>
  <path d="M52 128a98 34 0 0 1 196 0v14a98 34 0 0 1-196 0Z" fill="url(#@metal)"/>
  <ellipse cx="150" cy="128" rx="98" ry="34" fill="url(#@shell)" stroke="#ebf3ff" stroke-width="2"/>
  <ellipse cx="150" cy="126" rx="78" ry="26" fill="none" stroke="#7e97b3" stroke-width="2.4" opacity=".55"/>
  <circle cx="150" cy="112" r="22" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2.4"/>
  <circle cx="150" cy="112" r="12" fill="#0a1826"/>
  <path class="lamp-radiance" d="M150 104v8m6-6-6 6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M96 148h20m68 0h20" stroke="#7e97b3" stroke-width="3" stroke-linecap="round" opacity=".6"/>`;


drawings.switch = `
  <rect x="81" y="26" width="138" height="174" rx="26" fill="url(#@metal)"/>
  <rect x="81" y="20" width="138" height="172" rx="24" fill="url(#@shell)" stroke="#ebf3ff"/>
  <rect x="95" y="34" width="110" height="143" rx="15" fill="#122035"/>
  <g class="switch-rocker">
    <rect x="98" y="37" width="104" height="132" rx="13" fill="url(#@dark)" stroke="url(#@edge)"/>
    <rect x="138" y="55" width="24" height="4" rx="2" fill="currentColor"/>
    <circle class="switch-light" cx="150" cy="64" r="55" fill="url(#@bloom)" opacity=".45"/>
    <path d="M150 90v17m-9-13a17 17 0 1 0 18 0" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M116 163h68" stroke="#536b85" stroke-width="2" stroke-linecap="round"/>
  </g>`;

// These two drawings use their own aspect ratio. Prefix gradient and
// reference IDs per panel since both panels stay mounted.
const fan = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 140" aria-hidden="true" style="display:block;width:100%;height:auto;stroke:none;fill:none">
  <defs>
    <linearGradient id="@case" x1=".2" y1=".04" x2=".75" y2="1">
      <stop stop-color="#63777b"/><stop offset=".22" stop-color="#384a51"/><stop offset=".48" stop-color="#27353d"/><stop offset=".94" stop-color="#0f191f"/><stop offset="1" stop-color="#33434a"/>
    </linearGradient>
    <linearGradient id="@lip" x1=".4" y1="0" x2=".6" y2="1">
      <stop stop-color="#829997"/><stop offset=".26" stop-color="#4f6266"/><stop offset=".7" stop-color="#344449"/><stop offset="1" stop-color="#657476"/>
    </linearGradient>
    <radialGradient id="@shaft">
      <stop stop-color="#32464e"/><stop offset=".58" stop-color="#1a2e35"/><stop offset=".91" stop-color="#0f1b21"/><stop offset="1" stop-color="#081014"/>
    </radialGradient>
    <linearGradient id="@blade" x1=".08" y1=".25" x2=".91" y2=".86">
      <stop stop-color="#589486"/><stop offset=".26" stop-color="#8ecfba"/><stop offset=".65" stop-color="#6da59b"/><stop offset=".96" stop-color="#396c6a"/>
    </linearGradient>
    <radialGradient id="@hub" cx=".4" cy=".28" r=".82">
      <stop stop-color="#4e6669"/><stop offset=".78" stop-color="#26373f"/><stop offset="1" stop-color="#18252c"/>
    </radialGradient>
    <linearGradient id="@shine" x1=".2" y1=".02" x2=".83" y2=".92">
      <stop stop-color="#b9e2d9" stop-opacity=".22"/><stop offset=".6" stop-color="#d2f6f0" stop-opacity="0"/><stop offset="1" stop-color="#0b171d" stop-opacity=".16"/>
    </linearGradient>
    <g id="@wing">
      <path d="M68 67C64 58 50 51 44 37C41 30 44 24 54 21C62 18 80 17 89 22C94 25 93 30 88 35C80 44 76 55 76 66Z" fill="url(#@blade)" stroke="#94cdbc" stroke-width=".6"/>
      <path d="M69 65C65 54 52 42 52 34C51 28 59 22 70 20C53 20 41 25 44 36C50 51 64 59 68 67Z" fill="#2c5c5b" opacity=".48"/>
      <path d="M48 32Q49 22 73 20M89 25Q93 27 87 34C80 42 76 49 75 56" stroke="#d2ffeb" stroke-width=".8" stroke-opacity=".61" stroke-linecap="round"/>
    </g>
    <path id="@wire" d="M70 55Q61 37 70 14" fill="none"/>
    <g id="@wires">
      <use href="#@wire"/>
      <use href="#@wire" transform="rotate(7.5 70 70)"/>
      <use href="#@wire" transform="rotate(15 70 70)"/>
      <use href="#@wire" transform="rotate(22.5 70 70)"/>
      <use href="#@wire" transform="rotate(30 70 70)"/>
      <use href="#@wire" transform="rotate(37.5 70 70)"/>
    </g>
    <g id="@guard" fill="none">
      <use href="#@wires"/>
      <use href="#@wires" transform="rotate(45 70 70)"/>
      <use href="#@wires" transform="rotate(90 70 70)"/>
      <use href="#@wires" transform="rotate(135 70 70)"/>
      <use href="#@wires" transform="rotate(180 70 70)"/>
      <use href="#@wires" transform="rotate(225 70 70)"/>
      <use href="#@wires" transform="rotate(270 70 70)"/>
      <use href="#@wires" transform="rotate(315 70 70)"/>
      <circle cx="70" cy="70" r="28"/>
      <circle cx="70" cy="70" r="43"/>
    </g>
  </defs>
  <circle cx="70" cy="72" r="65" fill="#081014" opacity=".75"/>
  <circle cx="70" cy="70" r="65.5" fill="url(#@case)" stroke="url(#@lip)" stroke-width="1.25"/>
  <circle cx="70" cy="70" r="61.5" stroke="#111d24" stroke-width=".95"/>
  <circle cx="70" cy="70" r="59.4" fill="#1d2b31" stroke="url(#@lip)" stroke-width="1.35"/>
  <circle cx="70" cy="70" r="56.2" fill="url(#@shaft)"/>
  <g class="fan-rotor">
    <use href="#@wing"/>
    <use href="#@wing" transform="rotate(72 70 70)"/>
    <use href="#@wing" transform="rotate(144 70 70)"/>
    <use href="#@wing" transform="rotate(216 70 70)"/>
    <use href="#@wing" transform="rotate(288 70 70)"/>
  </g>
  <use href="#@guard" stroke="#081921" stroke-width="1.3" stroke-opacity=".64"/>
  <use href="#@guard" transform="translate(.1 -.46)" stroke="#6b8385" stroke-width=".4" stroke-opacity=".79"/>
  <circle cx="70" cy="70" r="56.4" stroke="#546a70" stroke-width="1.1"/>
  <circle cx="70" cy="70" r="55.7" fill="url(#@shine)"/>
  <circle cx="70" cy="70" r="16.6" fill="#18282f" stroke="#142129" stroke-width="1.6"/>
  <circle cx="70" cy="70" r="14.8" fill="url(#@hub)" stroke="url(#@lip)" stroke-width=".95"/>
  <circle cx="70" cy="70" r="11" stroke="#8ae9c8" stroke-width="1.1" opacity=".89"/>
  <path d="M66 70H74" stroke="#8adfc3" stroke-width="2.3" stroke-linecap="round"/>
</svg>`;
const curtain = roller => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 378 180" aria-hidden="true" style="display:block;width:100%;height:auto;stroke:none;fill:none">
  <defs>
    <clipPath id="@crop"><rect width="378" height="180" rx="13"/></clipPath>
    <linearGradient id="@sky" x2="0" y2="1">
      <stop stop-color="#6d91a5"/><stop offset=".31" stop-color="#b1cbd1"/><stop offset=".54" stop-color="#efdac2"/><stop offset=".77" stop-color="#b8d0d1"/><stop offset="1" stop-color="#93aeb3"/>
    </linearGradient>
    <radialGradient id="@sun">
      <stop stop-color="#fff2c8" stop-opacity=".94"/><stop offset=".43" stop-color="#ffdeb2" stop-opacity=".35"/><stop offset="1" stop-color="#fff8e2" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="@peak" x2="0" y2="1">
      <stop stop-color="#7693a1"/><stop offset=".75" stop-color="#adbec0"/><stop offset="1" stop-color="#c9d0c9"/>
    </linearGradient>
    <linearGradient id="@lake" x2="0" y2="1">
      <stop stop-color="#d6d5c9"/><stop offset=".48" stop-color="#a4bcbc"/><stop offset="1" stop-color="#648b93"/>
    </linearGradient>
    <linearGradient id="@depth" x2="0" y2="1">
      <stop stop-color="#091e2d" stop-opacity=".48"/><stop offset=".15" stop-color="#091e2d" stop-opacity="0"/><stop offset=".72" stop-color="#091e2d" stop-opacity="0"/><stop offset="1" stop-color="#091e2d" stop-opacity=".42"/>
    </linearGradient>
    <linearGradient id="@weft">
      <stop stop-color="#24373e"/><stop offset=".1" stop-color="#3b555c"/><stop offset=".29" stop-color="#68878a"/><stop offset=".41" stop-color="#739395"/><stop offset=".56" stop-color="#617e82"/><stop offset=".76" stop-color="#466065"/><stop offset=".94" stop-color="#293e44"/><stop offset="1" stop-color="#24373e"/>
    </linearGradient>
    <linearGradient id="@sheen" x1=".09" y1="1" x2=".94" y2=".1">
      <stop stop-color="#0d1e27" stop-opacity=".53"/><stop offset=".76" stop-color="#29464b" stop-opacity=".03"/><stop offset="1" stop-color="#c3e0d8" stop-opacity=".18"/>
    </linearGradient>
    <linearGradient id="@lip">
      <stop stop-color="#293f46"/><stop offset=".53" stop-color="#506c71"/><stop offset=".9" stop-color="#7c9e9f"/><stop offset="1" stop-color="#aecbc6"/>
    </linearGradient>
    <linearGradient id="@contact">
      <stop stop-color="#12252f" stop-opacity=".38"/><stop offset="1" stop-color="#12252f" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="@rail" x2="0" y2="1">
      <stop stop-color="#37494f"/><stop offset=".27" stop-color="#4e6065"/><stop offset=".42" stop-color="#304148"/><stop offset=".86" stop-color="#182930"/><stop offset="1" stop-color="#53686b"/>
    </linearGradient>
    <pattern id="@knit" width="3" height="3" patternUnits="userSpaceOnUse">
      <path d="M.5 0v3M0 1.5h3" stroke="#c6d5ce" stroke-opacity=".12" stroke-width=".6"/>
    </pattern>
    <g id="@wave">
      <path d="M1 7C2 24-1 129-1 180H30C27 112 31 38 29 7Z" fill="url(#@weft)"/>
      <path d="M8 9C10 15 9 118 7 167M25 10C23 37 24 111 26 176" stroke="#c6ebe3" stroke-opacity=".11" stroke-width=".9"/>
      <path d="M0 168q14 4 29 0" stroke="#1c343c" stroke-opacity=".4" stroke-width="1.2"/>
    </g>
    <g id="@panel">
      <path d="M0 5H188V180H0Z" fill="#23363b"/>
      <use href="#@wave"/>
      <use href="#@wave" transform="translate(29 0) scale(1.05 1)"/>
      <use href="#@wave" transform="translate(59 0) scale(.95 1)"/>
      <use href="#@wave" transform="translate(86 0) scale(1.1 1)"/>
      <use href="#@wave" transform="translate(118 0)"/>
      <use href="#@wave" transform="translate(147 0) scale(.94 1)"/>
      <path d="M0 6H188V180H0Z" fill="url(#@sheen)"/>
      <path d="M173 9H189V180H173C176 122 171 54 173 9Z" fill="url(#@lip)"/>
      <path d="M0 6H189V180H0Z" fill="url(#@knit)"/>
      <path d="M188.5 9V180" stroke="#2a434b"/>
      <path d="M181 77v26" stroke="#182b32" stroke-width="5" stroke-linecap="round" stroke-opacity=".42"/>
      <path d="M181 77v26" stroke="#c5f8e5" stroke-width="3" stroke-linecap="round"/>
    </g>
  </defs>
  <g clip-path="url(#@crop)">
    <rect width="378" height="180" fill="url(#@sky)"/>
    <circle cx="219" cy="67" r="71" fill="url(#@sun)"/>
    <circle cx="219" cy="67" r="13" fill="#fff3d1"/>
    <path d="M40 64q21-8 49-4 45 4 82 2-83 8-131 2M205 51q29-2 45-6 41 1 61 5-52-1-106 1M155 79q25-6 53-4l67 2q-85 3-120 2Z" fill="#fff2da" opacity=".38"/>
    <path d="M0 77L36 50l31 18L93 58l16 7 20 17 21-8 24 10 18-4 22 11 24-12 14 3 19-18 18-6 15 9 20-11 54 15v58H0Z" fill="url(#@peak)"/>
    <path d="M0 80q25-27 62-14t36 12q16-5 33 8l21 11 29 6 33 7 31-16 18-2 41-21 21 2 53-27v89H0Z" fill="#7797a1" opacity=".75"/>
    <path d="M0 89q62-21 92-2l19 2 32 18 40 4 31 7 40-6 31-17 14-1q24-13 40-12l39-17v61H0Z" fill="#567780"/>
    <path d="M0 115H378V180H0Z" fill="url(#@lake)"/>
    <path d="M0 87L41 75l45 25 35 7 32 13 12 4H0ZM378 66l-26 25-15 3-29 14-31 1-32 14h133Z" fill="#405e68"/>
    <path d="M94 131h78m21-14h48m-72 7h79m-37 11h42m-74 8h39m71-16h27m-187 26h64m42-6h34" stroke="#fcf0d5" stroke-linecap="round" stroke-opacity=".59"/>
    <path d="M0 100q37-5 70 13l17 8 26 5 27 11 33 2 18 11 24 7 33 23H0ZM378 92l-38 20-21 2-23 19-22 2-33 23-20 6-24 16h181Z" fill="#324e56"/>
    <path d="M0 118q41 0 62 14l32 2 33 20 20 5 32 21H0ZM378 97l-55 39-21 1-32 24-27 19h135Z" fill="#213b45"/>
    <path d="M85 6H110L47 160H22ZM115 6h6L48 174h-6ZM275 6h38l-69 168h-38Z" fill="#f9fffe" opacity=".065"/>
    <rect width="378" height="180" fill="url(#@depth)"/>
    <path d="M119 7V174M259 7V174" stroke="#30444d" stroke-width="6"/>
    <path d="M122 8V174M256 8V174" stroke="#c7e2de" stroke-opacity=".6" stroke-width="1.4"/>
    <path d="M0 171H378V180H0Z" fill="url(#@rail)"/>
    ${roller ? `
    <g class="roller-shade">
      <linearGradient id="@cloth" x2="0" y2="1">
        <stop stop-color="#829da4"/><stop offset=".22" stop-color="#cbd9d6"/><stop offset="1" stop-color="#a1b5ba"/>
      </linearGradient>
      <rect width="378" height="174" fill="url(#@cloth)"/>
      <path d="M5 0v173M373 0v173" stroke="#f0f2ec" stroke-opacity=".45"/>
      <rect y="172" width="378" height="8" rx="3" fill="url(#@rail)"/>
      <path d="M5 173h368" stroke="#edf7f4" stroke-opacity=".65"/>
    </g>` : `
    <g class="blind-slats">
      <defs>
        <linearGradient id="@slat" x2="0" y2="1">
          <stop stop-color="#88a9aa"/><stop offset="1" stop-color="#243e48"/>
        </linearGradient>
      </defs>
      ${Array.from({ length: 12 }, (_, i) => `<g transform="translate(0 ${i * 15})"><rect width="378" height="15" fill="url(#@slat)"/></g>`).join('')}
    </g>
    <g class="curtain-half">
      <path d="M189 6h14v174h-14Z" fill="url(#@contact)"/>
      <use href="#@panel"/>
    </g>
    <g class="curtain-half right">
      <g transform="translate(378 0) scale(-1 1)">
        <path d="M189 6h14v174h-14Z" fill="url(#@contact)"/>
        <use href="#@panel"/>
      </g>
    </g>`}
    <rect width="378" height="10" fill="url(#@rail)"/>
    <rect y="10" width="378" height="3" fill="#101e24" opacity=".28"/>
  </g>
  <rect x=".75" y=".75" width="376.5" height="178.5" rx="12.25" stroke="#839f9e" stroke-opacity=".58" stroke-width="1.5"/>
</svg>`;

drawings['bath-heater'] = `
  <rect x="18" y="52" width="264" height="134" rx="18" fill="url(#@metal)"/>
  <rect x="18" y="42" width="264" height="132" rx="18" fill="url(#@shell)" stroke="#d5e2f0"/>
  <rect x="30" y="54" width="108" height="108" rx="10" fill="#ebf5ff" stroke="#738aa2"/>
  <rect class="lamp-radiance" x="30" y="54" width="108" height="108" rx="10" fill="#ffdfab"/>
  <rect x="149" y="54" width="120" height="73" rx="9" fill="url(#@dark)"/>
  <path d="M157 63h104m-104 11h104m-104 11h104m-104 11h104m-104 11h104m-104 11h104" stroke="#acbfce" stroke-width="5" stroke-linecap="round"/>
  <rect x="149" y="134" width="120" height="28" rx="9" fill="url(#@metal)"/>
  <rect x="153" y="139" width="112" height="13" rx="5" fill="url(#@shell)"/>`;

drawings['air-purifier'] = `
  <rect x="91" y="42" width="118" height="156" rx="22" fill="url(#@shell)" stroke="url(#@edge)"/>
  <path d="M91 113q59 15 118 0" stroke="#849aaf" stroke-width="2"/>
  <path d="M102 127v45m12-43v48m12-46v49m12-48v49m12-49v49m12-49v49m12-50v49m12-51v48m12-50v45" stroke="#71869a" stroke-linecap="round" stroke-width="5"/>
  <rect x="91" y="13" width="118" height="52" rx="23" fill="url(#@shell)" stroke="#ecf4fc"/>
  <g transform="translate(150 39) scale(1 .43)">
    <circle r="48" fill="url(#@dark)"/>
    <circle r="32" fill="none" stroke="#b4c7db" stroke-width="29" stroke-dasharray="3 4"/>
    <circle r="14" fill="url(#@shell)"/>
  </g>
  <circle cx="150" cy="90" r="17" fill="url(#@dark)"/>
  <circle class="lamp-radiance" cx="150" cy="90" r="12" stroke="currentColor" stroke-width="2.5"/>`;

drawings['exhaust-fan'] = `
  <rect x="55" y="19" width="190" height="184" rx="22" fill="url(#@metal)"/>
  <rect x="55" y="10" width="190" height="184" rx="22" fill="url(#@shell)" stroke="#d6e5fa"/>
  <g transform="translate(80 32)">
    <circle cx="70" cy="70" r="78" fill="url(#@dark)" stroke="#71889d" stroke-width="5"/>
    <g class="fan-rotor">
      ${Array.from({ length: 5 }, (_, i) => `<path transform="rotate(${72 * i} 70 70)" d="M63 58Q76 37 52 15C43 2 117 -5 94 34L77 60Z" fill="url(#@shell)"/>`).join('')}
    </g>
    <circle cx="70" cy="70" r="55" stroke="#c4d3df" stroke-width="3"/>
    <circle cx="70" cy="70" r="20" fill="url(#@shell)" stroke="url(#@edge)"/>
  </g>`;

drawings['smart-plug'] = `
  <rect x="63" y="30" width="174" height="174" rx="21" fill="url(#@metal)"/>
  <rect x="63" y="21" width="174" height="174" rx="21" fill="url(#@shell)" stroke="#ebf3ff"/>
  <path d="M128 52v19m44-19v19m-22 12v18m-34 31 10-17m58 17-10-17" stroke="#22354b" stroke-linecap="round" stroke-width="9"/>
  <rect x="122" y="155" width="56" height="16" rx="8" fill="url(#@metal)"/>
  <circle cx="191" cy="163" r="4" fill="#31465d"/><circle class="lamp-radiance" cx="191" cy="163" r="4" fill="currentColor"/>`;

drawings.climate = `
  <rect x="35" y="44" width="230" height="91" rx="18" fill="url(#@metal)"/>
  <rect x="35" y="40" width="230" height="87" rx="16" fill="url(#@shell)" stroke="#d6e5fa"/>
  <path d="M44 94H256" stroke="#6f88a4"/>
  <rect x="52" y="102" width="196" height="19" rx="6" fill="#223952"/>
  <path d="M55 108H245M55 115H245" stroke="#7285a2" stroke-width="2"/>
  <rect x="210" y="61" width="35" height="17" rx="5" fill="#233e58"/>
  <path d="M219 70H236" stroke="currentColor" stroke-linecap="round" stroke-width="3.5"/>
  <g class="ac-air">
    <path d="M60 120H240L278 197H22Z" fill="url(#@tint)" opacity=".28"/>
    <path d="M94 135q0 33-34 33m64-33q0 49-35 55m61-55v58m26-58q0 49 35 55m-5-55q0 33 34 33"
      stroke="currentColor" stroke-linecap="round" stroke-width="2.6"/>
  </g>`;

drawings.thermostat = `
  <rect x="58" y="20" width="184" height="184" rx="36" fill="url(#@metal)"/>
  <rect x="58" y="14" width="184" height="184" rx="36" fill="url(#@shell)" stroke="#d6e5fa"/>
  <circle cx="150" cy="106" r="78" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="3"/>
  <path d="M104 152a65 65 0 1 1 92 0" stroke="currentColor" opacity=".65" stroke-dasharray="2 5" stroke-width="8"/>
  <g stroke="currentColor" stroke-linecap="round" stroke-width="5">
    <path d="M140 108V78a10 10 0 0 1 20 0v30a18 18 0 1 1-20 0Z"/>
    <path d="M150 94v29m19-41h7m-7 12h4"/>
    <circle cx="150" cy="123" r="4" fill="currentColor"/>
  </g>
  <path d="M124 160h12m28 0h12m-6-6v12" stroke="#c6d5e9" stroke-linecap="round" stroke-width="3"/>`;

drawings.temperature = `
  <rect x="111" y="14" width="54" height="150" rx="27" fill="url(#@shell)"/>
  <circle cx="138" cy="158" r="42" fill="url(#@shell)"/>
  <path d="M138 41v113" stroke="#1b304d" stroke-width="30" stroke-linecap="round"/>
  <circle cx="138" cy="158" r="31" fill="#1b304d"/>
  <path d="M138 79v79" stroke="currentColor" stroke-width="17" stroke-linecap="round"/>
  <circle cx="138" cy="158" r="24" fill="currentColor"/>
  <path d="M121 155q3-11 14-13" stroke="#fffbf0" stroke-linecap="round" stroke-width="4" opacity=".8"/>
  <path d="M182 37h22m-22 15h12m-12 15h22m-22 15h12m-12 15h22m-22 15h12" stroke="currentColor" stroke-linecap="round" stroke-width="3"/>`;
drawings.humidity = `
  <path d="M150 17C144 38 84 94 84 131a66 66 0 0 0 132 0C216 94 156 38 150 17Z" stroke="currentColor" stroke-width="2.5" fill="url(#@tint)"/>
  <path d="M86 120q28-13 65 0t63 0a65 65 0 1 1-128 0" fill="url(#@bloom)"/>
  <path d="M132 144l36-44M102 127q0-13 10-30" stroke="#dbf5ff" stroke-width="5" stroke-linecap="round"/>
  <g stroke="#dbf5ff" stroke-width="4"><circle cx="135" cy="106" r="8"/><circle cx="165" cy="138" r="8"/></g>`;
drawings.sensor = `
  <circle cx="150" cy="109" r="84" fill="url(#@metal)" stroke="url(#@shell)" stroke-width="3"/>
  <circle cx="150" cy="109" r="73" fill="#122339" stroke="#405b76" stroke-width="2"/>
  <circle cx="150" cy="109" r="65" stroke="currentColor" stroke-width="6" stroke-dasharray="2 8.21"/>
  <path d="M102 112h20l12-24 20 46 13-32 9 10h22" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="5"/>`;

drawings.motion = `
  <g stroke="currentColor"><circle cx="150" cy="105" r="91" opacity=".21"/><circle cx="150" cy="105" r="62" opacity=".5"/><circle cx="150" cy="105" r="36" opacity=".8"/></g>
  <path d="M150 105V14a91 91 0 0 1 91 91Z" fill="url(#@tint)" opacity=".4"/>
  <path d="M150 105l76-50" stroke="currentColor" stroke-width="2"/>
  <circle cx="150" cy="105" r="10" fill="url(#@shell)"/>
  <g class="presence"><circle cx="189" cy="78" r="22" fill="url(#@bloom)"/><circle cx="189" cy="78" r="6" fill="#fff"/></g>`;
drawings.door = `
  <path d="M74 192V34h130v158" fill="url(#@tint)" opacity=".7"/>
  <path d="M73 194V30h134v164" stroke="url(#@shell)" stroke-width="9" stroke-linejoin="round"/>
  <g class="door-leaf">
    <rect x="79" y="35" width="121" height="159" fill="url(#@dark)" stroke="#879db3" stroke-width="2"/>
    <path d="M93 52h94v66H93zM93 132h94v48H93z" stroke="url(#@edge)" stroke-width="2"/>
    <rect x="172" y="114" width="20" height="6" rx="3" fill="#ffd196"/>
  </g>
  <rect x="226" y="83" width="18" height="55" rx="7" fill="url(#@shell)"/>
  <circle cx="235" cy="96" r="4" fill="currentColor"/>
  <path d="M55 196H226" stroke="url(#@edge)" stroke-width="5" stroke-linecap="round"/>`;
drawings.smoke = `
  <circle cx="150" cy="113" r="86" fill="url(#@metal)"/>
  <circle cx="150" cy="105" r="86" fill="url(#@shell)"/>
  <circle cx="150" cy="105" r="68" stroke="#3a5169" stroke-width="12" stroke-dasharray="2.5 5.13"/>
  <circle cx="150" cy="105" r="50" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="4"/>
  <path d="M143 88c-10 12-14 15-14 26a21 21 0 0 0 42 0c0-16-12-25-18-36q4 18-9 26z" fill="currentColor"/>
  <circle cx="150" cy="168" r="15" fill="url(#@bloom)"/><circle cx="150" cy="168" r="4" fill="currentColor"/>`;

// Utility bills and air quality read like metering instruments: a wall plate,
// a numeric LCD and the utility's own pictogram. Live values stay outside the
// drawing as text nodes, matching every other card.
drawings['electricity-meter'] = `
  <rect x="34" y="24" width="232" height="140" rx="16" fill="url(#@metal)"/>
  <rect x="34" y="16" width="232" height="138" rx="15" fill="url(#@shell)" stroke="#d6e5fa"/>
  <rect x="46" y="28" width="208" height="102" rx="9" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <rect x="58" y="40" width="128" height="44" rx="5" fill="#0b1c2e"/>
  <path d="M96 44l-18 26h13l-4 18 21-28H95Z" fill="url(#@tint)"/>
  <path d="M96 44l-18 26h13l-4 18 21-28H95Z" fill="currentColor" fill-opacity=".85"/>
  <path d="M198 44h42M198 56h30M198 68h36" stroke="#9db4cc" stroke-width="4" stroke-linecap="round"/>
  <path d="M58 100h60M58 114h96" stroke="#7e97b3" stroke-width="7" stroke-linecap="round"/>
  <circle cx="228" cy="108" r="9" fill="#12233a" stroke="#5d7690" stroke-width="2"/>
  <path class="lamp-radiance" d="M228 101v14m-6-11 4 8m8-8-4 8" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
  <rect x="66" y="138" width="168" height="8" rx="4" fill="url(#@metal)"/>
  <path d="M150 164c0 22-38 22-38 0s38-22 38 0Z" fill="url(#@bloom)" opacity=".5"/>`;

drawings['gas-meter'] = `
  <rect x="40" y="22" width="220" height="142" rx="16" fill="url(#@metal)"/>
  <rect x="40" y="14" width="220" height="140" rx="15" fill="url(#@shell)" stroke="#d6e5fa"/>
  <rect x="52" y="26" width="196" height="100" rx="9" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <rect x="64" y="38" width="120" height="40" rx="5" fill="#0b1c2e"/>
  <path d="M108 42c7 8 15 13 15 21a15 15 0 0 1-30 0c0-4 2-8 5-12 1 4 3 6 6 7-2-6-1-13 4-16Z" fill="currentColor" fill-opacity=".9"/>
  <path d="M196 42h40M196 54h28M196 66h34" stroke="#9db4cc" stroke-width="4" stroke-linecap="round"/>
  <path d="M64 96h56M64 110h88" stroke="#7e97b3" stroke-width="7" stroke-linecap="round"/>
  <rect x="58" y="134" width="54" height="12" rx="5" fill="url(#@metal)"/>
  <rect x="188" y="134" width="54" height="12" rx="5" fill="url(#@metal)"/>
  <path class="lamp-radiance" d="M150 168c0 18-32 18-32 0s32-18 32 0Z" fill="url(#@bloom)" opacity=".55"/>`;

drawings['air-quality-monitor'] = `
  <rect x="70" y="10" width="160" height="166" rx="34" fill="url(#@metal)"/>
  <rect x="70" y="2" width="160" height="164" rx="33" fill="url(#@shell)" stroke="#d6e5fa"/>
  <rect x="84" y="16" width="132" height="136" rx="24" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <g transform="translate(150 76)"><g class="fan-rotor">
    <circle r="44" fill="none" stroke="currentColor" stroke-opacity=".28" stroke-width="2" stroke-dasharray="3 6"/>
    <circle r="30" fill="none" stroke="currentColor" stroke-opacity=".5" stroke-width="2.4" stroke-dasharray="2 7"/>
    <circle r="7" fill="currentColor" fill-opacity=".85"/>
    <path d="M0-7C-6-26 18-34 22-16 10-16 4-12 0-7Z" fill="currentColor" fill-opacity=".65"/>
    <path d="M7 0C26-6 34 18 16 22 16 10 12 4 7 0Z" fill="currentColor" fill-opacity=".65"/>
    <path d="M0 7C6 26-18 34-22 16-10 16-4 12 0 7Z" fill="currentColor" fill-opacity=".65"/>
    <path d="M-7 0C-26 6-34-18-16-22c0 12 4 18 9 22Z" fill="currentColor" fill-opacity=".65"/>
  </g></g>
  <path d="M104 132h92M104 146h64" stroke="#7e97b3" stroke-width="6" stroke-linecap="round"/>
  <circle cx="196" cy="139" r="5" fill="currentColor" fill-opacity=".8"/>`;

drawings['camera'] = `
  <rect x="58" y="18" width="184" height="150" rx="30" fill="url(#@metal)"/>
  <rect x="58" y="10" width="184" height="148" rx="29" fill="url(#@shell)" stroke="#d6e5fa"/>
  <circle cx="150" cy="84" r="56" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="3"/>
  <circle cx="150" cy="84" r="42" fill="#0a1826"/>
  <circle cx="150" cy="84" r="30" fill="url(#@dark)" stroke="#3c577233" stroke-width="8"/>
  <circle cx="150" cy="84" r="17" fill="#050d18"/>
  <path d="M150 67a17 17 0 0 1 14 26" stroke="#9fd4ff" stroke-opacity=".8" stroke-width="3" stroke-linecap="round"/>
  <circle cx="150" cy="84" r="7" fill="url(#@tint)"/>
  <circle cx="150" cy="84" r="3.4" fill="#eaf6ff"/>
  <path d="M96 44a64 64 0 0 1 34-18" stroke="#cfe2f5" stroke-width="3" stroke-linecap="round" opacity=".7"/>
  <circle cx="196" cy="52" r="5" fill="#132538" stroke="#5d7690" stroke-width="2"/>
  <circle class="lamp-radiance" cx="196" cy="52" r="4" fill="currentColor"/>
  <path d="M116 132h68M126 146h48" stroke="#7e97b3" stroke-width="6" stroke-linecap="round"/>
  <ellipse cx="150" cy="188" rx="88" ry="12" fill="url(#@bloom)" opacity=".4"/>`;

drawings['gas-safety-sensor'] = `
  <rect x="64" y="20" width="172" height="148" rx="26" fill="url(#@metal)"/>
  <rect x="64" y="12" width="172" height="146" rx="25" fill="url(#@shell)" stroke="#d6e5fa"/>
  <circle cx="150" cy="85" r="58" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="3"/>
  ${Array.from({ length: 7 }, (_, i) => `<path d="M112 ${55 + i * 9}h76" stroke="#7e97b3" stroke-width="4" stroke-linecap="round" opacity="${0.9 - i * 0.08}"/>`).join('')}
  <path d="M150 52c9 10 18 16 18 26a18 18 0 0 1-36 0c0-6 3-11 7-16 1 5 4 8 8 9-2-5-1-12 3-19Z" fill="currentColor" fill-opacity=".9"/>
  <circle cx="204" cy="52" r="6" fill="#132538" stroke="#5d7690" stroke-width="2"/>
  <circle class="lamp-radiance" cx="204" cy="52" r="5" fill="currentColor"/>
  <path d="M118 152h64" stroke="#7e97b3" stroke-width="6" stroke-linecap="round"/>`;

drawings['water-leak-sensor'] = `
  <ellipse cx="150" cy="176" rx="96" ry="14" fill="url(#@shadow)"/>
  <path d="M226 168a76 20 0 0 0-152 0" stroke="url(#@edge)" stroke-width="3" fill="none"/>
  <path d="M74 168v-34a76 34 0 0 1 152 0v34Z" fill="url(#@shell)" stroke="url(#@edge)" stroke-width="3"/>
  <ellipse cx="150" cy="134" rx="76" ry="34" fill="url(#@shell)"/>
  <ellipse cx="150" cy="130" rx="56" ry="24" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <path d="M96 128q18-16 40-14M164 140q26 2 40-10" stroke="#9db4cc" stroke-width="3" stroke-linecap="round" opacity=".7"/>
  <path d="M150 92c5 6 11 10 11 16a11 11 0 0 1-22 0c0-4 2-7 4-10 1 3 2 4 5 5-1-3-1-7 2-11Z" fill="currentColor" fill-opacity=".9"/>
  <g class="presence"><circle cx="118" cy="130" r="14" fill="url(#@bloom)" opacity=".55"/><circle cx="118" cy="130" r="4" fill="#fff"/></g>
  <path d="M64 176q10 6 20 0t20 0q10 6 20 0" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" opacity=".6"/>`;

drawings['climate-sensor'] = `
  <rect x="80" y="20" width="140" height="150" rx="24" fill="url(#@metal)"/>
  <rect x="80" y="12" width="140" height="148" rx="23" fill="url(#@shell)" stroke="#d6e5fa"/>
  <path d="M118 138V64a16 16 0 0 1 32 0v74a26 26 0 1 1-32 0Z" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2.5"/>
  <path d="M134 74v70" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>
  <circle cx="134" cy="148" r="15" fill="currentColor"/>
  <path d="M125 145q3-8 11-9" stroke="#fffbf0" stroke-width="3.4" stroke-linecap="round" opacity=".85"/>
  <path d="M170 44a30 30 0 0 1 30 30c0 12-9 19-14 24-4 4-6 8-6 14h-20c0-11 3-17 9-23 6-7 11-10 11-15a10 10 0 0 0-20 0Z" fill="url(#@tint)" fill-opacity=".3" stroke="currentColor" stroke-width="3"/>
  <path d="M168 132h24M172 144h16" stroke="#7e97b3" stroke-width="5" stroke-linecap="round"/>`;

drawings['water-purifier'] = `
  <rect x="92" y="72" width="116" height="118" rx="18" fill="url(#@metal)"/>
  <rect x="92" y="64" width="116" height="116" rx="17" fill="url(#@shell)" stroke="#d6e5fa"/>
  <rect x="104" y="78" width="92" height="88" rx="10" fill="url(#@dark)" stroke="url(#@edge)" stroke-width="2"/>
  <path d="M116 94h68M116 106h52M116 118h68" stroke="#7e97b3" stroke-width="5" stroke-linecap="round" opacity=".75"/>
  <path d="M150 168c14 0 26 9 26 21H124c0-12 12-21 26-21Z" fill="url(#@tint)" fill-opacity=".35"/>
  <rect x="104" y="30" width="92" height="26" rx="12" fill="url(#@shell)" stroke="#d6e5fa"/>
  <rect x="116" y="36" width="68" height="14" rx="7" fill="url(#@dark)"/>
  <path d="M128 43h34" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity=".8"/>
  <path d="M196 44h26l8 8v10h-18l-6-6" stroke="url(#@shell)" stroke-width="7" fill="none" stroke-linecap="round"/>
  <path d="M222 66q8 4 0 8" stroke="#9fd4ff" stroke-width="3" fill="none" stroke-linecap="round" opacity=".8"/>
  <ellipse cx="150" cy="196" rx="66" ry="9" fill="url(#@bloom)" opacity=".45"/>`;

drawings.binary_sensor = `
  <path d="M150 16q37 26 76 27v58q0 66-76 100-76-34-76-100V43q39-1 76-27Z" fill="url(#@dark)" stroke="url(#@shell)" stroke-width="4"/>
  <path d="M150 32q28 19 60 23v46q0 56-60 83-60-27-60-83V55q32-4 60-23Z" stroke="currentColor" fill="url(#@tint)" fill-opacity=".23"/>
  <g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="9">
    <path class="shield-ok" d="m120 103 20 21 41-45"/><path class="shield-alert" d="M150 76v34m0 20v1"/>
  </g>`;
drawings.scene = `
  <circle cx="195" cy="62" r="42" fill="url(#@bloom)"/>
  <path d="M192 32a28 28 0 1 0 34 34 28 28 0 0 1-34-34" fill="#ffe5b0"/>
  <path d="m54 161 85-42 108 34-82 48Z" fill="url(#@metal)" stroke="url(#@edge)" stroke-width="2"/>
  <path d="M80 103l41-34 43 55v58l-84-26Z" fill="url(#@shell)"/>
  <path d="M164 124l61-32v55l-61 35Z" fill="url(#@metal)"/>
  <path d="M66 108l54-50 61 72-17 5-45-56-39 35Z" fill="#9c9dce"/>
  <path d="M120 58l61-24 58 64-58 32Z" fill="url(#@dark)" stroke="url(#@edge)"/>
  <path d="M97 116l17 6v23l-17-6ZM129 132l21 6v38l-21-6ZM181 132l29-15v18l-29 16Z" fill="#ffcf94"/>
  <path d="m54 60 3 10 9 3-9 3-3 10-3-10-10-3 10-3ZM239 33l2 6 7 2-7 2-2 7-2-7-7-2 7-2Z" fill="currentColor"/>`;

export function deviceArt(kind, panelId) {
  if (kind === 'cover' || kind === 'rollerBlind' || kind === 'fan') {
    return (kind === 'fan' ? fan : curtain(kind === 'rollerBlind')).replaceAll('@', panelId + '-art-');
  }
  const drawing = drawings[kind] || drawings.switch;
  return `<svg viewBox="0 0 300 222" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="@shell" x2=".85" y2="1">
        <stop stop-color="#f5f8ff"/><stop offset=".45" stop-color="#c6d5e9"/><stop offset="1" stop-color="#7890ad"/>
      </linearGradient>
      <linearGradient id="@metal">
        <stop stop-color="#324864"/><stop offset=".23" stop-color="#7086a4"/><stop offset=".68" stop-color="#374860"/><stop offset="1" stop-color="#122032"/>
      </linearGradient>
      <linearGradient id="@edge" x2=".8" y2="1">
        <stop stop-color="#9cb7d5"/><stop offset="1" stop-color="#284466"/>
      </linearGradient>
      <linearGradient id="@dark" x2=".4" y2="1">
        <stop stop-color="#344d6d"/><stop offset="1" stop-color="#101c31"/>
      </linearGradient>
      <linearGradient id="@tint" x2=".1" y2="1">
        <stop stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="@bloom">
        <stop stop-color="currentColor" stop-opacity=".85"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="@shadow">
        <stop stop-color="#030a19" stop-opacity=".75"/><stop offset="1" stop-color="#030a19" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="150" cy="201" rx="122" ry="17" fill="url(#@shadow)"/>
    ${drawing}
  </svg>`.replaceAll('@', panelId + '-art-');
}
