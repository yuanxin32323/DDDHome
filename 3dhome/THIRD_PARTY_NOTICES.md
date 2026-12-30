# Third-party software

The runtime uses Three.js 0.170.0 (MIT). Its original LICENSE is retained when
the Docker build copies the Three.js package. Runtime models in this repository
are generated in JavaScript, not downloaded third-party model files.

Playwright is a development-only dependency under Apache-2.0. It and its notices
remain in the npm dependency distribution and are not copied into the runtime image.
Base images carry their own component licenses; these remain in the image layers.

PDF.js (`pdfjs-dist` 6.4.299) is used to render a selected PDF page locally before
AI recognition. It is licensed under Apache-2.0. Its original LICENSE, bundled
font and WebAssembly notices remain in the copied npm package. PDF.js is served
locally; opening a PDF does not send the original document to an external service.

The Home Assistant add-on bridge uses ws 8.23.4 (MIT). Its original LICENSE
is included with the ws package in the runtime image.

## Three.js license

The MIT License

Copyright © 2010-2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## clock-weather-card (MIT)

The weather card particle physics (js/weather-physics.js), card Canvas drawing
(js/weather-animation.js) and weather-state/icon mapping conventions are adapted
from clock-weather-card v3.2.2
(https://github.com/pkissling/clock-weather-card) at commit
ba33e2cff1f63fff7eb8fb6e69cd418e48eee2a1. The code is adapted into plain browser ES
modules (no Lit / Lovelace runtime dependency); source files carry attribution
headers.

# MIT License

Copyright (c) 2026 Patrick Kissling

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Meteocons (@meteocons/svg and @meteocons/svg-static, MIT)

Weather icons in js/weather-icons.js are embedded inline from the official Meteocons
packages @meteocons/svg@3.0.0-next.10 (fill animated SVG with SMIL) and
@meteocons/svg-static@3.0.0-next.10 (fill static SVG). They are served locally from
DDDHome and add no npm runtime dependency or external SVG request.

MIT License

Copyright (c) 2020-present Bas Milius

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
