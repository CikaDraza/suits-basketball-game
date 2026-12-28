#!/usr/bin/env python3
"""Build the two light player models the game loads from their archived originals.

    python3 scripts/optimize_characters.py          # check the active files
    python3 scripts/optimize_characters.py --write  # rebuild them

Needs numpy, scipy and Pillow. What changes, and nothing else:
- only the color textures stay, at 1024 px; the relief and gloss maps give way to one
  roughness per material. The empty space between the UV islands takes the color of the
  nearest cloth or skin, so the smaller mip levels no longer bleed black onto the suits;
- the Mixamo mannequin in Shaq's file goes, with its own armature and its raw clip;
- Chuck's neck at the back runs straight down inside a slightly higher suit collar.
Skeletons, skin weights, the walk clip and the face morphs are copied byte for byte,
apart from the vertices of Chuck's neck and collar.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / "public/models"
SIZE = 1024
QUALITY = 90
DTYPES = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
CHARACTERS = {
    "shaquille_oneal.glb": {
        "source": "archives/shaquille_oneal_walking_test.glb",
        "sha256": "9ddf028f4b4f2e7074c715ee08a8d8f3ec5fdf6e2159b4c35cc3dc4b49eda5d9",
        "root": "shaquille_oneal_Meters",
        "head": "shaq_HeadSkin",
    },
    "charles_barkley.glb": {
        "source": "archives/charles_barkley.org.glb",
        "sha256": "6136e174eac70efd7d82dfe913761c531d194c3956565941bfb39837207b7795",
        "root": "charles_barkley_Meters",
        "head": "charles_HeadSkin",
    },
}
CLOTH_ROUGHNESS = 0.9
SKIN_ROUGHNESS = 0.7


class Glb:
    def __init__(self, data: bytes):
        length = struct.unpack("<I", data[12:16])[0]
        self.json = json.loads(data[20 : 20 + length])
        self.views = []
        start = 28 + length
        for view in self.json["bufferViews"]:
            at = start + view.get("byteOffset", 0)
            self.views.append(bytearray(data[at : at + view["byteLength"]]))

    def array(self, index: int) -> np.ndarray:
        """A writable view of an accessor (these files are neither strided nor shared)."""
        accessor = self.json["accessors"][index]
        assert "sparse" not in accessor and "byteStride" not in self.json["bufferViews"][accessor["bufferView"]]
        parts = COMPONENTS[accessor["type"]]
        return np.frombuffer(
            self.views[accessor["bufferView"]],
            DTYPES[accessor["componentType"]],
            accessor["count"] * parts,
            accessor.get("byteOffset", 0),
        ).reshape(-1, parts)

    def mesh(self, name: str) -> dict:
        return next(m for m in self.json["meshes"] if m["name"].startswith(name))

    def pack(self) -> bytes:
        body = bytearray()
        for view, data in zip(self.json["bufferViews"], self.views):
            body += b"\0" * (-len(body) % 4)
            view["byteOffset"], view["byteLength"] = len(body), len(data)
            body += data
        body += b"\0" * (-len(body) % 4)
        self.json["buffers"] = [{"byteLength": len(body)}]
        text = json.dumps(self.json, separators=(",", ":"), ensure_ascii=False).encode()
        text += b" " * (-len(text) % 4)
        total = 28 + len(text) + len(body)
        head = struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<I4s", len(text), b"JSON")
        return head + text + struct.pack("<I4s", len(body), b"BIN\0") + bytes(body)


def keep(items: list, used: set) -> tuple[list, dict]:
    order = sorted(used)
    return [items[i] for i in order], {old: new for new, old in enumerate(order)}


def prune(glb: Glb, root: str) -> None:
    """Keep one character's node tree and only what it refers to."""
    j = glb.json
    top = next(i for i, n in enumerate(j["nodes"]) if n.get("name") == root)
    nodes, queue = set(), [top]
    while queue:
        i = queue.pop()
        nodes.add(i)
        queue += j["nodes"][i].get("children", [])
    j["animations"] = [
        a for a in j["animations"] if all(c["target"]["node"] in nodes for c in a["channels"])
    ]
    j["nodes"], node = keep(j["nodes"], nodes)
    for n in j["nodes"]:
        if "children" in n:
            n["children"] = [node[c] for c in n["children"]]
    j["scenes"][j.get("scene", 0)]["nodes"] = [node[top]]
    j["meshes"], mesh = keep(j["meshes"], {n["mesh"] for n in j["nodes"] if "mesh" in n})
    j["skins"], skin = keep(j["skins"], {n["skin"] for n in j["nodes"] if "skin" in n})
    for n in j["nodes"]:
        if "mesh" in n:
            n["mesh"] = mesh[n["mesh"]]
        if "skin" in n:
            n["skin"] = skin[n["skin"]]
    primitives = [p for m in j["meshes"] for p in m["primitives"]]
    j["materials"], material = keep(j["materials"], {p["material"] for p in primitives})
    # Every place that names an accessor, as (holder, key).
    links = [(s, "inverseBindMatrices") for s in j["skins"]]
    for s in j["skins"]:
        s["joints"] = [node[i] for i in s["joints"]]
    for p in primitives:
        p["material"] = material[p["material"]]
        links.append((p, "indices"))
        for group in [p["attributes"], *p.get("targets", [])]:
            links += [(group, key) for key in group]
    for a in j["animations"]:
        for c in a["channels"]:
            c["target"]["node"] = node[c["target"]["node"]]
        links += [(s, key) for s in a["samplers"] for key in ("input", "output")]
    j["accessors"], accessor = keep(j["accessors"], {holder[key] for holder, key in links})
    for holder, key in links:
        holder[key] = accessor[holder[key]]
    textures = [
        m["pbrMetallicRoughness"]["baseColorTexture"]
        for m in j["materials"]
        if "baseColorTexture" in m["pbrMetallicRoughness"]
    ]
    j["textures"], texture = keep(j["textures"], {t["index"] for t in textures})
    for t in textures:
        t["index"] = texture[t["index"]]
    j["images"], image = keep(j["images"], {t["source"] for t in j["textures"]})
    for t in j["textures"]:
        t["source"] = image[t["source"]]
    views = [(i, "bufferView") for i in j["images"]]
    for a in j["accessors"]:
        views += [(h, "bufferView") for h in (a, *a.get("sparse", {}).values()) if isinstance(h, dict) and "bufferView" in h]
    used = {holder[key] for holder, key in views}
    glb.views, _ = keep(glb.views, used)
    j["bufferViews"], view = keep(j["bufferViews"], used)
    for holder, key in views:
        holder[key] = view[holder[key]]


def flatten_materials(glb: Glb, head: str) -> None:
    skin = {p["material"] for p in glb.mesh(head)["primitives"]}
    for i, m in enumerate(glb.json["materials"]):
        m.pop("normalTexture", None)
        # Its only use here is a weaker highlight, at the price of three's heavier physical shader.
        m.pop("extensions", None)
        pbr = m["pbrMetallicRoughness"]
        if pbr.pop("metallicRoughnessTexture", None):
            pbr["roughnessFactor"] = SKIN_ROUGHNESS if i in skin else CLOTH_ROUGHNESS
    glb.json.pop("extensionsUsed", None)


def shrink_textures(glb: Glb) -> None:
    j = glb.json
    for index, image in enumerate(j["images"]):
        picture = Image.open(io.BytesIO(bytes(glb.views[image["bufferView"]]))).convert("RGB")
        scale = np.array(picture.size)
        used = Image.new("L", picture.size)
        draw = ImageDraw.Draw(used)
        for p in (p for m in j["meshes"] for p in m["primitives"]):
            slot = j["materials"][p["material"]]["pbrMetallicRoughness"].get("baseColorTexture")
            if not slot or j["textures"][slot["index"]]["source"] != index:
                continue
            uv = glb.array(p["attributes"]["TEXCOORD_0"]) * scale - 0.5
            for a, b, c in glb.array(p["indices"]).reshape(-1, 3):
                draw.polygon([tuple(uv[a]), tuple(uv[b]), tuple(uv[c])], fill=255)
        _, (y, x) = distance_transform_edt(np.asarray(used) == 0, return_indices=True)
        filled = Image.fromarray(np.asarray(picture)[y, x])
        out = io.BytesIO()
        filled.resize((SIZE, SIZE), Image.BOX).save(
            out, "JPEG", quality=QUALITY, subsampling=0, optimize=True
        )
        glb.views[image["bufferView"]] = bytearray(out.getvalue())
        image["mimeType"] = "image/jpeg"


def smooth(low: float, high: float, value: np.ndarray) -> np.ndarray:
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def welded_normals(position: np.ndarray, triangles: np.ndarray) -> np.ndarray:
    _, weld = np.unique(np.round(position, 5), axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    a, b, c = (position[triangles[:, k]] for k in range(3))
    face = np.cross(b - a, c - a)
    total = np.zeros((weld.max() + 1, 3))
    for k in range(3):
        np.add.at(total, weld[triangles[:, k]], face)
    normal = total[weld]
    return normal / np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)


def seam_followers(position: np.ndarray, triangles: np.ndarray, region: np.ndarray) -> list:
    """Points that lie on the open edge of a neighbouring patch: (points, edge end, edge end, share)."""
    _, first, weld = np.unique(np.round(position, 5), axis=0, return_index=True, return_inverse=True)
    weld = weld.reshape(-1)
    count: dict = {}
    for t in weld[triangles]:
        for k in range(3):
            edge = tuple(sorted((t[k], t[(k + 1) % 3])))
            count[edge] = count.get(edge, 0) + 1
    point = position[first].astype(float)
    edges = np.array([e for e, n in count.items() if n == 1 and region[first[list(e)]].any()])
    start, along = point[edges[:, 0]], point[edges[:, 1]] - point[edges[:, 0]]
    length = np.maximum((along**2).sum(1), 1e-12)
    out = []
    for v in np.unique(edges):
        share = ((point[v] - start) * along).sum(1) / length
        gap = np.linalg.norm(start + share[:, None] * along - point[v], axis=1)
        gap[(share < 0.02) | (share > 0.98) | (edges == v).any(1)] = np.inf
        best = int(gap.argmin())
        if gap[best] < 0.0015:
            a, b = first[edges[best]]
            out.append((np.nonzero(weld == v)[0], a, b, share[best]))
    return out


def straighten_neck(glb: Glb) -> None:
    """Chuck: the hem of the head mesh was wider than the suit collar and came through it."""
    axis_x, axis_z = 0.002, -0.04
    names = [glb.json["nodes"][n]["name"] for n in glb.json["skins"][0]["joints"]]
    neck, chest = names.index("mixamorig:Neck"), names.index("mixamorig:Spine2")

    def around(position: np.ndarray, sides: float, throat: float):
        """Distance from the neck's axis, and 1 at the back fading out between two angles from it."""
        x, z = position[:, 0] - axis_x, position[:, 2] - axis_z
        angle = np.degrees(np.abs(np.arctan2(x, -z)))
        return np.hypot(x, z), 1 - smooth(sides, throat, angle)

    def reshape(primitive: dict, position: np.ndarray, moved: np.ndarray, amount: np.ndarray) -> None:
        attributes = primitive["attributes"]
        normal = glb.array(attributes["NORMAL"])
        fresh = welded_normals(moved, glb.array(primitive["indices"]).reshape(-1, 3))
        mixed = normal * (1 - amount[:, None]) + fresh * amount[:, None]
        length = np.linalg.norm(mixed, axis=1, keepdims=True)
        change = amount > 0
        normal[change] = (mixed / np.maximum(length, 1e-12))[change]
        position[change] = moved[change]
        accessor = glb.json["accessors"][attributes["POSITION"]]
        accessor["min"], accessor["max"] = position.min(0).tolist(), position.max(0).tolist()

    # The collar stands a centimeter higher and a little further from the neck.
    body = glb.mesh("tripo_mesh")["primitives"][0]
    position = glb.array(body["attributes"]["POSITION"])
    radius, back = around(position, 60, 130)
    amount = back * smooth(1.715, 1.765, position[:, 1]) * (radius < 0.16)
    moved = position.copy()
    grow = 1 + 0.006 * amount / np.maximum(radius, 1e-6)
    moved[:, 0] = axis_x + (position[:, 0] - axis_x) * grow
    moved[:, 2] = axis_z + (position[:, 2] - axis_z) * grow
    moved[:, 1] += 0.010 * amount
    reshape(body, position, moved, amount)

    # The neck narrows a little on its way into the collar and then goes straight down.
    head = glb.mesh("charles_HeadSkin")["primitives"][0]
    position = glb.array(head["attributes"]["POSITION"])
    radius, back = around(position, 95, 140)
    limit = 0.074 + 0.020 * smooth(1.775, 1.825, position[:, 1])
    amount = back * (1 - smooth(1.805, 1.825, position[:, 1]))
    narrow = 1 + (np.minimum(limit / np.maximum(radius, 1e-6), 1) - 1) * amount
    moved = position.copy()
    moved[:, 0] = axis_x + (position[:, 0] - axis_x) * narrow
    moved[:, 2] = axis_z + (position[:, 2] - axis_z) * narrow
    # The head is made of patches whose edges do not share points: keep them closed.
    region = amount > 0
    followers = seam_followers(position, glb.array(head["indices"]).reshape(-1, 3), region)
    for _ in range(3):
        for points, a, b, t in followers:
            offset = (moved[a] - position[a]) * (1 - t) + (moved[b] - position[b]) * t
            moved[points] = position[points] + offset
    height = position[:, 1].copy()
    reshape(head, position, moved, np.where((moved != position).any(1), np.maximum(amount, 1e-3), amount))

    # Inside the collar the neck follows the chest, so a nod does not push it out again.
    joints, weights = (glb.array(head["attributes"][k]) for k in ("JOINTS_0", "WEIGHTS_0"))
    follow = back * (1 - smooth(1.745, 1.800, height))
    share = np.zeros((len(position), len(names)))
    for k in range(4):
        np.add.at(share, (np.arange(len(position)), joints[:, k]), weights[:, k])
    share *= 1 - follow[:, None]
    share[:, [neck, chest]] += follow[:, None] * 0.5
    for _ in range(3):
        for points, a, b, t in followers:
            if follow[[a, b]].any() or follow[points].any():
                share[points] = share[a] * (1 - t) + share[b] * t
                follow[points] = np.maximum(follow[points], 1e-3)
    for i in np.nonzero(follow > 0)[0]:
        top = np.argsort(-share[i], kind="stable")[:4]
        joints[i] = np.where(share[i][top] > 0, top, 0)
        weights[i] = share[i][top] / share[i][top].sum()


def build(name: str) -> bytes:
    setup = CHARACTERS[name]
    data = (MODELS / setup["source"]).read_bytes()
    if hashlib.sha256(data).hexdigest() != setup["sha256"]:
        raise SystemExit(f"{setup['source']} is not the audited original")
    glb = Glb(data)
    flatten_materials(glb, setup["head"])
    prune(glb, setup["root"])
    shrink_textures(glb)
    if name == "charles_barkley.glb":
        straighten_neck(glb)
    return glb.pack()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    for name, setup in CHARACTERS.items():
        out = build(name)
        before = (MODELS / setup["source"]).stat().st_size
        if write:
            (MODELS / name).write_bytes(out)
        elif (MODELS / name).read_bytes() != out:
            raise SystemExit(f"{name} differs from a fresh build; run with --write")
        print(f"{name}: {before / 1e6:.2f} -> {len(out) / 1e6:.2f} MB  {hashlib.sha256(out).hexdigest()}")


if __name__ == "__main__":
    main()
