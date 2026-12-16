import { FRAGMENT_SHADER, VERTEX_SHADER } from './tides-sea-shader.ts';

type RampUniform = 'uAbyss' | 'uDeep' | 'uTide' | 'uShallow' | 'uCream';
type SeaUniform = 'uResolution' | 'uTime' | 'uPointer' | 'uEnergy' | 'uHorizon' | RampUniform;
type Rgb = readonly [number, number, number];
type RampColour = { readonly uniform: RampUniform; readonly rgb: Rgb };
type SeaUniforms = ReadonlyMap<SeaUniform, WebGLUniformLocation | null>;

const RAMP: readonly (readonly [RampUniform, string])[] = [
  ['uAbyss', '--tide-abyss'],
  ['uDeep', '--tide-deep'],
  ['uTide', '--tide-blue'],
  ['uShallow', '--tide-shallow'],
  ['uCream', '--tide-cream'],
];
const UNIFORMS: readonly SeaUniform[] = ['uResolution', 'uTime', 'uPointer', 'uEnergy', 'uHorizon', ...RAMP.map(([uniform]) => uniform)];
const HEX_COLOUR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const FULL_TRIANGLE = [-1, -1, 3, -1, -1, 3];

const channelOf = (pair: string): number => parseInt(pair, 16) / 255;

function rgbOf(value: string): Rgb | null {
  const match = HEX_COLOUR.exec(value.trim());
  if (!match) return null;
  const [, red = '', green = '', blue = ''] = match;
  return [channelOf(red), channelOf(green), channelOf(blue)];
}

function readRamp(): RampColour[] | null {
  const style = getComputedStyle(document.documentElement);
  const colours = RAMP.flatMap(([uniform, token]) => {
    const rgb = rgbOf(style.getPropertyValue(token));
    return rgb ? [{ uniform, rgb }] : [];
  });
  return colours.length === RAMP.length ? colours : null;
}

function compileShader(webgl: WebGLRenderingContext, type: GLenum, source: string): WebGLShader | null {
  const shader = webgl.createShader(type);
  if (!shader) return null;
  webgl.shaderSource(shader, source);
  webgl.compileShader(shader);
  return webgl.getShaderParameter(shader, webgl.COMPILE_STATUS) ? shader : null;
}

function linkProgram(webgl: WebGLRenderingContext): WebGLProgram | null {
  const vertex = compileShader(webgl, webgl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(webgl, webgl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vertex || !fragment) return null;
  const program = webgl.createProgram();
  webgl.attachShader(program, vertex);
  webgl.attachShader(program, fragment);
  webgl.linkProgram(program);
  return webgl.getProgramParameter(program, webgl.LINK_STATUS) ? program : null;
}

function prepareProgram(webgl: WebGLRenderingContext, program: WebGLProgram, colours: readonly RampColour[]): SeaUniforms {
  webgl.useProgram(program);
  webgl.bindBuffer(webgl.ARRAY_BUFFER, webgl.createBuffer());
  webgl.bufferData(webgl.ARRAY_BUFFER, new Float32Array(FULL_TRIANGLE), webgl.STATIC_DRAW);
  const corner = webgl.getAttribLocation(program, 'aCorner');
  webgl.enableVertexAttribArray(corner);
  webgl.vertexAttribPointer(corner, 2, webgl.FLOAT, false, 0, 0);
  const uniforms = new Map(UNIFORMS.map(name => [name, webgl.getUniformLocation(program, name)] as const));
  colours.forEach(({ uniform, rgb }) => webgl.uniform3f(uniforms.get(uniform) ?? null, ...rgb));
  return uniforms;
}

export type { SeaUniform, SeaUniforms };
export { linkProgram, prepareProgram, readRamp };
