import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { MODEL_ARCHIVES, MODEL_PATHS } from '../src/game/assets/manifest';

const read = (path: string) => readFile(new URL(`../public/${path}`, import.meta.url));

interface GlbJson {
  nodes: { name: string; children?: number[]; mesh?: number; [key: string]: unknown }[];
  meshes: { name: string; primitives: Primitive[] }[];
  materials: Record<string, unknown>[];
  images: { bufferView: number; mimeType: string }[];
  skins: { joints: number[]; inverseBindMatrices: number }[];
  animations: {
    name: string;
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { input: number; output: number }[];
  }[];
  accessors: { bufferView?: number; count: number; type: string; sparse?: unknown }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
}
interface Primitive {
  attributes: Record<string, number>;
  indices: number;
  targets?: Record<string, number>[];
}

/** The model's JSON, and a digest of the bytes behind an accessor. */
async function openGlb(path: string) {
  const bytes = await read(path);
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + length)) as GlbJson;
  const view = (index: number) => {
    const { byteOffset = 0, byteLength } = json.bufferViews[index];
    return bytes.subarray(28 + length + byteOffset, 28 + length + byteOffset + byteLength);
  };
  const digest = (index: number) => {
    const { bufferView, count, type, sparse } = json.accessors[index];
    const hash = createHash('sha256').update(`${count} ${type} ${sparse ? 'sparse' : ''}`);
    return (bufferView === undefined ? hash : hash.update(view(bufferView))).digest('hex');
  };
  return { bytes, json, view, digest };
}
type Glb = Awaited<ReturnType<typeof openGlb>>;

/** The character's bones and meshes in tree order, with their transforms but without file indices. */
function tree({ json }: Glb, root: string) {
  const out: unknown[] = [];
  const visit = (index: number, depth: number) => {
    const { children = [], mesh, ...node } = json.nodes[index];
    delete node.skin;
    out.push({ ...node, depth, mesh: mesh === undefined ? undefined : json.meshes[mesh].name });
    for (const child of children) visit(child, depth + 1);
  };
  visit(
    json.nodes.findIndex((node) => node.name === root),
    0,
  );
  return out;
}

function clips({ json, digest }: Glb) {
  return json.animations.map((clip) => ({
    name: clip.name,
    tracks: clip.channels.map(({ sampler, target }) => [
      json.nodes[target.node].name,
      target.path,
      digest(clip.samplers[sampler].input),
      digest(clip.samplers[sampler].output),
    ]),
  }));
}

test('the originals of both players stay archived, unchanged', async () => {
  const hash = async (path: string) =>
    createHash('sha256')
      .update(await read(path))
      .digest('hex');
  assert.deepEqual(
    {
      shaqOriginal: await hash(MODEL_ARCHIVES.shaqOriginal),
      shaqWalkingSource: await hash(MODEL_ARCHIVES.shaqWalkingSource),
      chuckOriginal: await hash(MODEL_ARCHIVES.chuckOriginal),
    },
    {
      shaqOriginal: '2501bf68c682e1f412df660aa239efec0865eedc3f9c042cc44ebcd9c850750b',
      shaqWalkingSource: '9ddf028f4b4f2e7074c715ee08a8d8f3ec5fdf6e2159b4c35cc3dc4b49eda5d9',
      chuckOriginal: '6136e174eac70efd7d82dfe913761c531d194c3956565941bfb39837207b7795',
    },
  );
  const entries = await readdir(new URL('../public/models/', import.meta.url));
  assert.deepEqual(entries.filter((file) => file.endsWith('.glb')).sort(), [
    'charles_barkley.glb',
    'shaquille_oneal.glb',
  ]);
});

for (const { path, source, root, edited } of [
  {
    path: MODEL_PATHS.shaq,
    source: MODEL_ARCHIVES.shaqWalkingSource,
    root: 'shaquille_oneal_Meters',
    edited: [] as string[],
  },
  {
    path: MODEL_PATHS.chuck,
    source: MODEL_ARCHIVES.chuckOriginal,
    root: 'charles_barkley_Meters',
    // His neck and the suit collar behind it.
    edited: ['charles_HeadSkin', 'tripo_mesh_a0750a7e-4012-4e54-a204-f5e85fc6fa98'],
  },
]) {
  test(`${path}: a light file with the original skeleton, clips, faces and body`, async () => {
    const light = await openGlb(path);
    const original = await openGlb(source);

    assert.ok(light.bytes.length < 3_000_000, `${light.bytes.length} bytes`);
    assert.equal(light.json.images.length, 2, 'one color texture for the body, one for the head');
    for (const image of light.json.images) {
      assert.equal(image.mimeType, 'image/jpeg');
      assert.deepEqual([...light.view(image.bufferView).subarray(0, 2)], [0xff, 0xd8]);
    }
    for (const material of light.json.materials) {
      assert.ok(!('normalTexture' in material) && !('extensions' in material));
      assert.ok(!('metallicRoughnessTexture' in (material.pbrMetallicRoughness as object)));
    }

    assert.deepEqual(tree(light, root), tree(original, root));
    assert.equal(light.json.nodes.length, tree(light, root).length, 'nothing beside the player');
    assert.equal(light.json.skins.length, 1);
    assert.equal(
      light.digest(light.json.skins[0].inverseBindMatrices),
      original.digest(original.json.skins[0].inverseBindMatrices),
    );
    assert.deepEqual(
      light.json.skins[0].joints.map((n) => light.json.nodes[n].name),
      original.json.skins[0].joints.map((n) => original.json.nodes[n].name),
    );
    const kept = clips(light).map((clip) => clip.name);
    assert.deepEqual(
      clips(light),
      clips(original).filter((clip) => kept.includes(clip.name)),
    );
    assert.ok(kept.includes('FaceDemo'));

    for (const mesh of light.json.meshes) {
      const before = original.json.meshes.find((m) => m.name === mesh.name)!;
      mesh.primitives.forEach((primitive, i) => {
        const was = before.primitives[i];
        const same = (now: Record<string, number>, then: Record<string, number>, keys: string[]) =>
          keys.forEach((key) =>
            assert.equal(light.digest(now[key]), original.digest(then[key]), `${mesh.name} ${key}`),
          );
        assert.equal(light.digest(primitive.indices), original.digest(was.indices));
        same(
          primitive.attributes,
          was.attributes,
          edited.includes(mesh.name) && i === 0 ? ['TEXCOORD_0'] : Object.keys(was.attributes),
        );
        (primitive.targets ?? []).forEach((target, t) =>
          same(target, was.targets![t], Object.keys(target)),
        );
      });
    }
  });
}
