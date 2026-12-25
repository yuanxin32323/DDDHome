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
