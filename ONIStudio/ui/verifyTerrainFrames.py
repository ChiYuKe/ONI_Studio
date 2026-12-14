"""Run with Python, Playwright and Edge. Check the production vertex shader's atlas UVs."""
from pathlib import Path
from subprocess import check_output

from playwright.sync_api import sync_playwright


vertex = check_output([
    'node', '--experimental-strip-types', '--input-type=module', '-e',
    "import {vertex} from './src/terrainShaders.ts';process.stdout.write(vertex)",
], cwd=Path(__file__).parent, encoding='utf-8')

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='msedge', args=['--enable-unsafe-swiftshader'])
    page = browser.new_page()
    result = page.evaluate('''vertex => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const program = gl.createProgram();
      function attach(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      }
      attach(gl.VERTEX_SHADER, vertex);
      attach(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        out vec4 color;
        void main(){ color=vec4(0.); }`);
      gl.transformFeedbackVaryings(program, ['tex'], gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const seconds = gl.getUniformLocation(program, 'seconds');
      gl.uniform1i(gl.getUniformLocation(program, 'objects'), 1);
      gl.uniform4f(gl.getUniformLocation(program, 'camera'), 0, 0, 1, 1);
      gl.vertexAttrib2f(2, 0, -1);
      // The sea tree fruit starts at tile 6 and loops after 41 frames. Tile 47
      // belongs to a wilted branch. Include other lengths and the atlas end.
      const clips = [[6,41,27], [6,41,30], [6,41,16], [6,41,0], [30,37,5], [978,46,45], [2303,1,0]];
      const ticks = Array.from({length: 125}, (_, i) => i);
      const samples = [];
      gl.enable(gl.RASTERIZER_DISCARD);
      const target = gl.TRANSFORM_FEEDBACK_BUFFER;
      const buffer = gl.createBuffer();
      gl.bindBufferBase(target, 0, buffer);
      const points = new Float32Array(2 * clips.length * ticks.length * 3);
      gl.bufferData(target, points.byteLength, gl.STREAM_READ);
      gl.beginTransformFeedback(gl.POINTS);
      for (const speed of [1,2,3]) for (const tick of ticks) {
        gl.uniform1f(seconds, (tick*speed+.25)/30);
        for (const [first,count,offset] of clips) {
          gl.vertexAttrib4f(1, first, count, 30, offset);
          gl.drawArrays(gl.POINTS, 0, 1);
          samples.push({speed,tick,first,count,offset,expected:first+(tick*speed+offset)%count});
        }
      }
      gl.endTransformFeedback();
      gl.getBufferSubData(target, 0, points);
      const error = gl.getError();
      if (error) throw Error('WebGL error '+error);
      samples.forEach((sample,i) => {
        // 48 is not a power of two, so the UV round trip lands a few ulps off the
        // exact tile index; compare the rounded cell instead of the raw float.
        const x=Math.round(points[2*i]*48), y=Math.round(points[2*i+1]*48);
        if (x!==sample.expected%48 || y!==Math.floor(sample.expected/48))
          throw Error(JSON.stringify({...sample,x,y}));
      });
      return samples.length;
    }''', vertex)
    browser.close()
    print(f'PASS: {result} animation frame selections')

