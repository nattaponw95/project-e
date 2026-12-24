"""Builds every model in the game and renders it to sprite sheets. Run after changing anything here:

  blender -b --factory-startup -P art/sprites.py -- src/client/sprites [--only=NAME] [--preview]

All frames are 128x160 px, 96 px to a tile. render.ts depends on the order of the frames.
Characters (feet 24 px above the bottom edge), 9 columns x 5 rows:
  rows 0-3 face down, up, left, right: stand, walk x6, place x2; row 4: die x4, win x4.
  Suits are grey here; NAME-suit.webp marks where they are, and render.ts colours them in.
field (tile centre 60 px above the bottom edge), one row: see FIELD.
hero: the picture on the first page.
--preview instead renders large front, side and back views of the characters.
"""
import math, os, sys, tempfile
import bpy, bmesh
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
OUT, PREVIEW = os.path.abspath(argv[0]), "--preview" in argv
FW, FH, TILE = 128, 160, 96
ELEVATION = math.radians(40)
FACING = {"down": 0, "up": 180, "left": -90, "right": 90}  # the models face -Y

# Parts of the suit, which players choose the colour of.
SUIT, SUIT_DARK = "#e6e6ea", "#a9a9b2"

materials = {}


def mat(color, rough=0.55, glow=0.0):
    key = (color, rough, glow)
    if key not in materials:
        m = bpy.data.materials.new(color)
        m.use_nodes = True
        m.node_tree.nodes.clear()
        bsdf = m.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        out = m.node_tree.nodes.new("ShaderNodeOutputMaterial")
        m.node_tree.links.new(bsdf.outputs[0], out.inputs[0])
        srgb = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        base = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
        bsdf.inputs["Base Color"].default_value = (*base, 1)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Emission Color"].default_value = (*base, 1)
        bsdf.inputs["Emission Strength"].default_value = glow
        materials[key] = (m, bsdf, base)
    return materials[key][0]


def pivot(parent, loc):
    o = bpy.data.objects.new("pivot", None)
    bpy.context.collection.objects.link(o)
    o.parent, o.location = parent, loc
    return o


def finish(bm, parent, loc, color, scale=(1, 1, 1), rot=(0, 0, 0), rough=0.55, glow=0.0):
    mesh = bpy.data.meshes.new("part")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat(color, rough, glow))
    o = bpy.data.objects.new("part", mesh)
    bpy.context.collection.objects.link(o)
    o.parent, o.location, o.scale = parent, loc, scale
    o.rotation_euler = [math.radians(a) for a in rot]
    return o


def ball(parent, loc, size, color, cut=None, **kw):
    """Ellipsoid with the given half-sizes. cut=(point, normal) removes the side the normal points to."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=1)
    if cut:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=cut[0], plane_no=cut[1], clear_outer=True)
        bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary])
    return finish(bm, parent, loc, color, scale=size, **kw)


def lathe(parent, loc, profile, color, depth=1.0, **kw):
    """Turns (radius, z) points around Z; depth squashes it front to back."""
    bm = bmesh.new()
    n = 40
    rings = [[bm.verts.new((r * math.cos(2 * math.pi * i / n), depth * r * math.sin(2 * math.pi * i / n), z))
              for i in range(n)] for r, z in profile]
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return finish(bm, parent, loc, color, **kw)


def limb(parent, top, bottom, length, color):
    """Rounded tube hanging down from the pivot."""
    arc = [math.radians(a) for a in range(0, 90, 15)]
    profile = [(bottom * math.sin(a) + 0.001, -length - bottom * math.cos(a)) for a in arc]
    profile += [(top * math.cos(a), top * math.sin(a)) for a in arc] + [(0.001, top)]
    return lathe(parent, (0, 0, 0), profile, color)


def ring(parent, loc, radius, thick, color, rot=(0, 0, 0), scale=(1, 1, 1), arc=360):
    bm = bmesh.new()
    n, m = 40, 12
    count = n if arc == 360 else n + 1
    rows = []
    for i in range(count):
        a = math.radians(arc) * i / n
        rows.append([bm.verts.new(((radius + thick * math.cos(b)) * math.cos(a),
                                   (radius + thick * math.cos(b)) * math.sin(a), thick * math.sin(b)))
                     for b in (2 * math.pi * j / m for j in range(m))])
    for i in range(n):
        a, b = rows[i], rows[(i + 1) % count]
        for j in range(m):
            bm.faces.new((a[j], b[j], b[(j + 1) % m], a[(j + 1) % m]))
    return finish(bm, parent, loc, color, rot=rot, scale=scale)


def box(parent, loc, size, color, bevel=0.02, **kw):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = [c * s for c, s in zip(v.co, size)]
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=3, profile=0.5, affect="EDGES")
    return finish(bm, parent, loc, color, **kw)


HEAD = (0.31, 0.28, 0.28)
LOOK_UP = 20  # degrees; the camera looks down, so a level face would seem to hang


class Character:
    def __init__(self, skin, top, sleeve, legs, shoes, hair, brows=None, smile=True):
        self.root = pivot(None, (0, 0, 0))
        self.torso = pivot(self.root, (0, 0, 0.24))
        self.head = pivot(self.torso, (0, 0, 0.56))
        self.arms, self.legs = {}, {}
        lathe(self.torso, (0, 0, 0), [(0.001, -0.05), (0.13, -0.045), (0.185, 0), (0.2, 0.08), (0.19, 0.18),
                                      (0.155, 0.28), (0.09, 0.335), (0.001, 0.345)], top, depth=0.82)
        for s in (-1, 1):
            leg = self.legs[s] = pivot(self.root, (0.09 * s, 0, 0.24))
            limb(leg, 0.085, 0.075, 0.13, legs)
            ball(leg, (0, -0.035, -0.195), (0.085, 0.125, 0.06), shoes)
            arm = self.arms[s] = pivot(self.torso, (0.175 * s, 0, 0.25))
            limb(arm, 0.066, 0.06, 0.16, sleeve)
            ball(arm, (0, 0, -0.235), (0.066, 0.066, 0.066), skin)
        ball(self.head, (0, 0, 0), HEAD, skin)
        self.eyes, self.crossed = [], []
        for s in (-1, 1):
            ball(self.head, (0.3 * s, 0.01, -0.03), (0.045, 0.05, 0.065), skin)
            self.eyes += [ball(self.head, (0.105 * s, -0.252, -0.02), (0.038, 0.03, 0.058), "#1b1a22", rough=0.2),
                          ball(self.head, (0.105 * s - 0.012, -0.279, 0.005), (0.013, 0.01, 0.017), "#ffffff")]
            self.crossed += [box(self.head, (0.11 * s, -0.27, -0.015), (0.13, 0.03, 0.032), "#1b1a22", 0.01, rot=(0, a, 0))
                             for a in (-45, 45)]
            box(self.head, (0.11 * s, -0.262, 0.085), (0.095, 0.03, 0.024), brows or hair, 0.01, rot=(0, 5 * s, 0))
        ball(self.head, (0, -0.285, -0.07), (0.03, 0.03, 0.025), skin)
        if smile:
            ring(self.head, (0, -0.25, -0.115), 0.04, 0.011, "#8a4a3a", rot=(-75, 0, 0), arc=180)

    def pose(self, arms=(0, 0), out=(8, 8), legs=(0, 0), squat=0.0, lean=0, nod=0, z=0.0, fall=0, ash=0.0, back=0.0):
        """Angles in degrees, right side (-X) first; positive arm and leg angles swing forward."""
        r = math.radians
        turn = self.root.rotation_euler.z
        self.root.location = (-math.sin(turn) * back, math.cos(turn) * back, z)
        self.root.rotation_euler.x = r(-fall)
        self.torso.location.z = 0.24 - squat
        self.torso.rotation_euler.x = r(lean)
        self.head.rotation_euler.x = r(nod - LOOK_UP)
        for i, s in enumerate((-1, 1)):
            self.arms[s].rotation_euler = (r(-arms[i]), r(-s * out[i]), 0)
            self.legs[s].rotation_euler.x = r(-legs[i])
            self.legs[s].location.z = 0.24 - squat
            self.legs[s].scale.z = (0.24 - squat) / 0.24
        for o in self.eyes:
            o.hide_render = ash > 0
        for o in self.crossed:
            o.hide_render = ash == 0
        for (color, *_), (_, bsdf, base) in materials.items():
            k = 0 if color == "#1b1a22" else ash  # the eyes stay black
            grey = 0.25 + 0.35 * sum(base) / 3
            bsdf.inputs["Base Color"].default_value = (*[c * (1 - k) + grey * k for c in base], 1)


def hair_cap(head, color, size, point, normal, **kw):
    return ball(head, (0, 0.012, 0.012), size, color, cut=(point, normal), **kw)


def it():
    c = Character("#f2c29b", SUIT, SUIT, "#34405e", "#f4f6fa", "#3a2a22")
    hair_cap(c.head, "#3a2a22", (0.335, 0.31, 0.31), (0, -0.55, 0.42), (0, -0.75, -0.66))
    for x, y, z, tilt in ((-0.17, -0.165, 0.165, 38), (-0.06, -0.2, 0.185, 24), (0.06, -0.2, 0.18, 16), (0.17, -0.16, 0.17, -30)):
        ball(c.head, (x, y, z), (0.085, 0.06, 0.12), "#3a2a22", rot=(-32, tilt, 0))
    for x, y, z, tilt in ((-0.06, 0.03, 0.31, -25), (0.05, 0.06, 0.32, 20)):
        ball(c.head, (x, y, z), (0.05, 0.05, 0.09), "#3a2a22", rot=(-20, tilt, 0))
    ring(c.head, (0, 0.02, 0.0), 0.345, 0.032, "#22252f", rot=(90, 0, 0), arc=180)
    for s in (-1, 1):
        ball(c.head, (0.34 * s, 0.02, -0.02), (0.06, 0.1, 0.11), "#22252f")
        ball(c.head, (0.385 * s, 0.02, -0.02), (0.03, 0.065, 0.075), "#5cd0ff", rough=0.3)
        limb(pivot(c.torso, (0.05 * s, -0.145, 0.27)), 0.011, 0.011, 0.09, "#ffffff")
    ring(c.torso, (0, 0.035, 0.3), 0.135, 0.06, SUIT_DARK, rot=(-12, 0, 0), scale=(1.1, 1, 1))
    ball(c.torso, (0, 0.14, 0.24), (0.14, 0.07, 0.12), SUIT_DARK)
    box(c.torso, (0, -0.145, 0.07), (0.2, 0.06, 0.1), SUIT_DARK, 0.025)
    return c


def accountant():
    c = Character("#ffd9b8", SUIT, "#fff8ec", "#5b4636", "#7a2f22", "#7a3b1d")
    hair_cap(c.head, "#7a3b1d", (0.335, 0.315, 0.31), (0, -0.5, 0.42), (0, -0.78, -0.62))
    ball(c.head, (0, 0.06, 0.36), (0.135, 0.13, 0.12), "#7a3b1d")
    ring(c.head, (0, 0.05, 0.285), 0.085, 0.025, "#ffd23f")
    for s in (-1, 1):
        ball(c.head, (0.14 * s, -0.165, 0.17), (0.16, 0.08, 0.08), "#7a3b1d", rot=(0, 28 * s, 22 * s))
        ring(c.head, (0.118 * s, -0.285, -0.02), 0.092, 0.015, "#2a2230", rot=(90, 0, 8 * s))
        box(c.head, (0.252 * s, -0.135, -0.015), (0.02, 0.27, 0.02), "#2a2230", 0.006, rot=(0, 0, -20 * s))
        ball(c.torso, (0.045 * s, -0.115, 0.305), (0.055, 0.035, 0.028), "#fff8ec", rot=(20, 30 * s, 0))
    box(c.head, (0, -0.3, -0.01), (0.05, 0.02, 0.02), "#2a2230", 0.006)
    for z in (0.0, 0.055):
        ring(c.torso, (0, 0, z), 0.192 + z * 0.1, 0.014, "#fff8ec", scale=(1, 0.82, 1))
    for z in (0.12, 0.18):
        ball(c.torso, (0, -0.165 + (z - 0.12) * 0.12, z), (0.016, 0.012, 0.016), "#fff8ec")
    return c


def warehouse():
    c = Character("#c98a5e", SUIT, "#39424f", "#39424f", "#a8672f", "#241a16", smile=False)
    hair_cap(c.head, "#241a16", (0.325, 0.3, 0.29), (0, -0.2, 0.2), (0, -0.85, -0.5))
    ball(c.head, (0, 0.0, 0.07), (0.345, 0.325, 0.29), SUIT, cut=((0, 0, 0.12), (0, 0, -1)))
    ball(c.head, (0, -0.27, 0.15), (0.215, 0.17, 0.03), SUIT_DARK, rot=(-14, 0, 0))
    ball(c.head, (0, 0, 0.36), (0.035, 0.035, 0.02), SUIT_DARK)
    box(c.head, (0, -0.262, 0.245), (0.14, 0.04, 0.08), "#fff4c2", 0.02, rot=(-38, 0, 0))
    for s in (-1, 1):
        ball(c.head, (0.052 * s, -0.275, -0.12), (0.075, 0.035, 0.032), "#241a16", rot=(0, 16 * s, 0))
        box(c.torso, (0.095 * s, -0.128, 0.19), (0.045, 0.05, 0.2), "#f3f7d0", 0.012, rot=(-14, 0, 0), rough=0.25)
        box(c.torso, (0.095 * s, 0.128, 0.19), (0.045, 0.05, 0.2), "#f3f7d0", 0.012, rot=(14, 0, 0), rough=0.25)
    ring(c.torso, (0, 0, 0.075), 0.193, 0.02, "#f3f7d0", scale=(1, 0.83, 1.3))
    return c


def boss():
    c = Character("#f7cba6", SUIT, SUIT, SUIT_DARK, "#2a2028", "#2b2a35", smile=False)
    hair_cap(c.head, "#2b2a35", (0.33, 0.315, 0.315), (0, -0.42, 0.4), (0, -0.8, -0.6), rough=0.25)
    ball(c.head, (0.03, -0.1, 0.225), (0.23, 0.2, 0.105), "#2b2a35", rot=(-14, 8, 0), rough=0.25)
    for s in (-1, 1):
        ball(c.head, (0.295 * s, 0.03, 0.045), (0.04, 0.12, 0.075), "#a9adba")
        box(c.torso, (0.072 * s, -0.14, 0.235), (0.055, 0.035, 0.19), SUIT_DARK, 0.012, rot=(-22, -24 * s, 0))
        box(c.head, (0.11 * s, -0.272, 0.09), (0.125, 0.04, 0.036), "#2b2a35", 0.014, rot=(0, -14 * s, 0))
    ball(c.torso, (0, -0.095, 0.25), (0.085, 0.06, 0.1), "#ffffff")
    ball(c.torso, (0, -0.158, 0.275), (0.036, 0.026, 0.03), "#22252f")
    box(c.torso, (0, -0.168, 0.15), (0.078, 0.03, 0.2), "#22252f", 0.02, rot=(-8, 0, 0))
    box(c.head, (0, -0.265, -0.135), (0.085, 0.03, 0.018), "#8a4a3a", 0.008)
    return c


CAST = {"it": it, "accountant": accountant, "warehouse": warehouse, "boss": boss}


def walk(i):
    a = math.sin(2 * math.pi * (i + 0.5) / 6)
    return dict(legs=(38 * a, -38 * a), arms=(-42 * a, 42 * a), out=(10, 10), z=0.035 * (1 - abs(a)), lean=4)


MOVES = [dict()] + [walk(i) for i in range(6)] + [
    dict(squat=0.05, back=0.06, lean=16, arms=(55, 55), out=(-6, -6), nod=-6),
    dict(squat=0.11, back=0.14, lean=30, arms=(66, 66), out=(-10, -10), nod=-14)]
ENDS = [
    dict(ash=0.5, z=0.1, arms=(0, 0), out=(125, 125), legs=(18, -18)),
    dict(ash=1, fall=8, out=(75, 75)),
    dict(ash=1, fall=50, out=(95, 95), legs=(20, 5)),
    dict(ash=1, fall=86, z=0.13, out=(100, 100), legs=(0, 0)),
    dict(squat=0.06, out=(100, 100)),
    dict(z=0.12, out=(125, 125), legs=(20, -10)),
    dict(z=0.2, out=(135, 135), legs=(35, -25)),
    dict(z=0.1, out=(120, 120), legs=(15, -5))]


def set_up_scene(foot, width=FW, height=FH, tile=TILE):
    """foot: pixels between the bottom of a frame and the ground point the model stands on."""
    scene = bpy.context.scene
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    scene.world = bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.75, 0.8, 1, 1)
    background.inputs[1].default_value = 0.55
    for energy, rot, color in ((3.0, (38, -28, 0), (1, 0.96, 0.88)), (1.3, (-60, 25, 0), (0.7, 0.8, 1))):
        light = bpy.data.lights.new("sun", "SUN")
        light.energy, light.color, light.angle = energy, color, 0.3
        o = bpy.data.objects.new("sun", light)
        o.rotation_euler = [math.radians(a) for a in rot]
        scene.collection.objects.link(o)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.type, cam.data.sensor_fit, cam.data.ortho_scale = "ORTHO", "VERTICAL", height / tile
    cam.rotation_euler.x = math.pi / 2 - ELEVATION
    mid = (height / 2 - foot) / tile
    s, c = math.sin(ELEVATION), math.cos(ELEVATION)
    cam.location = (0, mid * s - 5 * c, mid * c + 5 * s)


def render():
    """Renders the scene to an array, bottom row first."""
    scene = bpy.context.scene
    path = os.path.join(tempfile.gettempdir(), f"sprite-{os.getpid()}.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(scene.render.resolution_y, scene.render.resolution_x, 4)
    bpy.data.images.remove(img)
    os.remove(path)
    return px


def shot(r=2):
    """Renders with a dark outline of r pixels around the figure."""
    px = render()
    a = px[..., 3]
    edge = np.concatenate([a[:r].ravel(), a[-r:].ravel(), a[:, :r].ravel(), a[:, -r:].ravel()])
    assert edge.max() == 0, "the figure does not fit in its frame"
    grown = np.zeros_like(a)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy <= r * r:
                grown = np.maximum(grown, np.roll(a, (dy, dx), (0, 1)))
    line = np.array([0.09, 0.08, 0.13])
    out = np.zeros_like(px)
    under = grown * (1 - a)
    out[..., 3] = a + under
    out[..., :3] = (px[..., :3] * a[..., None] + line * under[..., None]) / np.maximum(out[..., 3:], 1e-6)
    return out


def show_suit_only():
    """Turns the suit plain white and all else black."""
    for (color, *_), (m, _, _) in materials.items():
        tree = m.node_tree
        flat = tree.nodes.new("ShaderNodeEmission")
        flat.inputs["Color"].default_value = (1, 1, 1, 1) if color in (SUIT, SUIT_DARK) else (0, 0, 0, 1)
        out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
        tree.links.new(flat.outputs[0], out.inputs[0])


def suit_mask(ash):
    px = render()
    mask = np.ones_like(px)
    mask[..., 3] = px[..., 0] ** 2.2 * px[..., 3] * (1 - ash)  # pixels are gamma encoded, coverage is not
    return mask


def save(cells, cols, rows, path):
    h, w = next(iter(cells.values())).shape[:2]
    sheet = np.zeros((rows * h, cols * w, 4), dtype=np.float32)
    for (col, row), px in cells.items():
        sheet[(rows - 1 - row) * h:(rows - row) * h, col * w:(col + 1) * w] = px
    img = bpy.data.images.new("sheet", cols * w, rows * h, alpha=True)
    img.pixels.foreach_set(sheet.ravel())
    img.file_format = "WEBP" if path.endswith("webp") else "PNG"
    img.save(filepath=path, quality=90)


def ground():
    """For things that fill a tile: the camera squashes the ground, and the board's tiles are square."""
    o = pivot(None, (0, 0, 0))
    o.scale.y = 1 / math.sin(ELEVATION)
    return o


# Kept low: anything taller hides the feet, items and bombs on the tile behind it.
def partition():
    g = ground()
    box(g, (0, 0, 0.11), (1, 1, 0.22), "#333d5e", 0.03, rough=0.9)
    box(g, (0, 0, 0.23), (0.99, 0.99, 0.04), "#5a6791", 0.015)


def cabinet():
    g = ground()
    box(g, (0, 0, 0.15), (0.94, 0.94, 0.3), "#8d97ad", 0.03, rough=0.4)
    box(g, (0, 0, 0.303), (0.8, 0.8, 0.012), "#a9b3c8", 0.005, rough=0.4)
    box(g, (0, -0.468, 0.15), (0.82, 0.02, 0.22), "#b3bccf", 0.008, rough=0.4)
    box(g, (0, -0.485, 0.105), (0.26, 0.03, 0.04), "#4a5268", 0.01)
    box(g, (0, -0.48, 0.195), (0.22, 0.012, 0.055), "#ffffff", 0.004)


def crate():
    g = ground()
    box(g, (0, 0, 0.1), (0.86, 0.86, 0.2), "#c08a50", 0.02, rough=0.9)
    box(g, (0, 0, 0.235), (0.93, 0.93, 0.11), "#dba86a", 0.02, rough=0.9)
    box(g, (0, 0, 0.292), (0.2, 0.92, 0.008), "#f0dcae", 0.003)
    box(g, (0, -0.432, 0.1), (0.34, 0.012, 0.11), "#fff8ec", 0.004)
    box(g, (0, -0.44, 0.1), (0.24, 0.012, 0.025), "#e2483d", 0.004)


def clock(parent, tilt=0, spark=0.0):
    """The bomb: an alarm clock on a lit fuse."""
    c = pivot(parent, (0, 0, 0.02))
    c.rotation_euler = (math.radians(-22), math.radians(tilt), 0)
    lathe(c, (0, 0, 0.29), [(0.001, -0.1), (0.22, -0.1), (0.27, -0.06), (0.27, 0.06), (0.24, 0.1), (0.001, 0.1)], "#e2483d", rot=(90, 0, 0), rough=0.35)
    lathe(c, (0, -0.1, 0.29), [(0.001, 0), (0.205, 0), (0.2, 0.015), (0.001, 0.015)], "#fffdf2", rot=(90, 0, 0))
    box(c, (0, -0.125, 0.355), (0.035, 0.02, 0.15), "#1b1a22", 0.008)
    box(c, (-0.045, -0.125, 0.315), (0.03, 0.02, 0.12), "#1b1a22", 0.008, rot=(0, -60, 0))
    ball(c, (0, -0.125, 0.29), (0.03, 0.02, 0.03), "#1b1a22")
    for s in (-1, 1):
        ball(c, (0.17 * s, 0, 0.53), (0.115, 0.1, 0.085), "#ffc83d", rot=(0, 32 * s, 0), rough=0.3)
        ball(c, (0.16 * s, -0.01, 0.045), (0.05, 0.06, 0.06), "#3a3f52")
    if spark:
        limb(pivot(c, (0, 0, 0.7)), 0.025, 0.025, 0.14, "#4a3a30")
        ball(c, (0, 0, 0.74), (0.1 * spark, 0.1 * spark, 0.1 * spark), "#ff9a2e", glow=1.0)
        ball(c, (0, -0.06, 0.74), (0.06 * spark, 0.06 * spark, 0.06 * spark), "#fff3b0", glow=1.5)


def coaster():
    lathe(ground(), (0, 0, 0), [(0.001, 0), (0.42, 0), (0.42, 0.03), (0.001, 0.03)], "#ffd23f")
    lathe(ground(), (0, 0, 0.03), [(0.001, 0), (0.36, 0), (0.36, 0.012), (0.001, 0.012)], "#fff8e6")


def more_bombs():
    coaster()
    p = pivot(None, (-0.06, 0, 0.04))
    p.scale = (0.78, 0.78, 0.78)
    clock(p)
    for size in ((0.24, 0.05, 0.08), (0.08, 0.05, 0.24)):
        box(None, (0.24, -0.25, 0.2), size, "#1fae5a", 0.015)


def megaphone():
    coaster()
    m = pivot(None, (0.02, -0.05, 0.3))
    m.rotation_euler = (math.radians(20), math.radians(-68), 0)
    lathe(m, (0, 0, 0), [(0.001, -0.26), (0.075, -0.26), (0.085, -0.08), (0.12, 0.02), (0.25, 0.24), (0.265, 0.24), (0.265, 0.27), (0.23, 0.27), (0.08, 0.08), (0.001, 0.08)], "#ff6b3d", rough=0.4)
    ring(m, (0, 0, 0.255), 0.25, 0.028, "#ffffff")
    ring(m, (0, 0, -0.08), 0.085, 0.025, "#ffffff")
    box(m, (-0.13, 0, -0.1), (0.17, 0.06, 0.07), "#3a3f52", 0.02)


def coffee():
    coaster()
    lathe(None, (0, 0, 0.04), [(0.001, 0), (0.135, 0), (0.19, 0.4), (0.001, 0.4)], "#ffffff")
    lathe(None, (0, 0, 0.04), [(0.001, 0.11), (0.156, 0.11), (0.182, 0.29), (0.001, 0.29)], "#2a7de1", rough=0.8)
    lathe(None, (0, 0, 0.44), [(0.001, 0), (0.21, 0), (0.21, 0.035), (0.17, 0.05), (0.165, 0.09), (0.001, 0.09)], "#4a3226")
    box(None, (0, -0.1, 0.535), (0.08, 0.03, 0.01), "#1b1a22", 0.003)


def tongue(parent, loc, r, h, color, glow, lean):
    profile = [(0.001, 0), (r * 0.7, 0.03 * h), (r, 0.2 * h), (r * 0.85, 0.42 * h), (r * 0.45, 0.7 * h), (r * 0.15, 0.9 * h), (0.001, h)]
    lathe(parent, loc, profile, color, glow=glow, rough=1, rot=(0, lean, 0))


def flame(size, rise):
    g = ground()
    ball(g, (0, 0, 0.02), (0.46 * size, 0.46 * size, 0.1), "#ff5a1f", glow=0.75, rough=1)
    for color, k, glow in (("#ff5a1f", 1, 0.75), ("#ffa62b", 0.68, 0.9), ("#fff0a0", 0.38, 1.1)):
        for x, y, r, h, lean in ((-0.24, 0.2, 0.17, 0.55, -10), (0.24, 0.2, 0.17, 0.6, 10), (0, 0.12, 0.22, 0.95, 4),
                                 (-0.29, -0.12, 0.16, 0.5, -16), (0.29, -0.12, 0.16, 0.45, 16), (0.02, -0.22, 0.2, 0.55, -5)):
            r, h = r * k * size, h * 0.8 * (0.35 + 0.65 * k) * size
            tongue(g, (x * size, y * size - (1 - k) * 0.35 * size, 0.02), r, h, color, glow, lean)
    for x, y, z, turn in ((-0.3, -0.1, 0.35, 35), (0.32, -0.05, 0.45, -28), (0.06, -0.12, 0.72, 14)):
        box(None, (x * (0.8 + rise * 0.35), y - 0.25, z * (0.7 + rise * 0.5)), (0.13, 0.012, 0.17), "#ffffff", 0.004, rot=(-35, turn + 60 * rise, turn), glow=0.3)


# None is carpet, which is painted rather than modelled.
FIELD = [None, None, partition, cabinet, crate, lambda: clock(None, -5, 1.0), lambda: clock(None, 5, 1.35),
         more_bombs, megaphone, coffee, lambda: flame(0.9, 0), lambda: flame(1, 0.4), lambda: flame(0.82, 0.7), lambda: flame(0.68, 0.9)]


def carpet(shade, seed):
    px = np.zeros((FH, FW, 4), dtype=np.float32)
    noise = np.random.default_rng(seed).normal(0, 0.012, (TILE // 2, TILE // 2)).repeat(2, 0).repeat(2, 1)
    x, y = (FW - TILE) // 2, 60 - TILE // 2
    px[y:y + TILE, x:x + TILE, :3] = np.array(shade) / 255 + noise[..., None]
    px[y:y + TILE, x:x + TILE, 3] = 1
    return px


def hero():
    """The four in their first colours, looking pleased, with a bomb at their feet."""
    set_up_scene(100, 1040, 450, 260)
    colors = ("#4aa8ff", "#ff9a2e", "#3fd07f", "#ff6fbe")
    poses = (dict(out=(100, 12), lean=2), dict(arms=(40, 0), out=(20, 40)), dict(out=(14, 118)), dict(out=(42, 42), nod=4))
    for build, color, pose, x, y, turn in zip(CAST.values(), colors, poses, (-1.4, -0.58, 0.58, 1.4), (0, 0.15, 0.15, 0), (14, 6, -6, -14)):
        materials.clear()  # each gets its own, so they can be coloured apart
        c = build()
        c.pose(**pose)
        c.root.location.x, c.root.location.y = x, y
        c.root.rotation_euler.z = math.radians(turn)
        for key, (_, bsdf, base) in materials.items():
            if key[0] in (SUIT, SUIT_DARK):
                k = 1 if key[0] == SUIT else 0.6
                bsdf.inputs["Base Color"].default_value = (*[(int(color[i:i + 2], 16) / 255) ** 2.2 * k for i in (1, 3, 5)], 1)
    bomb = pivot(None, (0, -0.45, 0))
    bomb.scale = (1.1, 1.1, 1.1)
    clock(bomb, 5, 1.35)
    return shot(4)


only = next((a[7:] for a in argv if a.startswith("--only=")), None)
os.makedirs(OUT, exist_ok=True)
for name, build in CAST.items():
    if only and name != only:
        continue
    print("rendering", name)
    materials.clear()
    if PREVIEW:
        set_up_scene(24 * 4, FW * 4, FH * 4, TILE * 4)
        c = build()
        c.pose()
        cells = {}
        for col, angle in enumerate((0, 35, 90, 180)):
            c.root.rotation_euler.z = math.radians(angle)
            cells[col, 0] = shot(8)
        save(cells, 4, 1, os.path.join(OUT, f"{name}-preview.png"))
        continue
    set_up_scene(24)
    c = build()
    frames = [(col, row, angle, pose) for row, angle in enumerate(FACING.values()) for col, pose in enumerate(MOVES)]
    frames += [(col, 4, 0, pose) for col, pose in enumerate(ENDS)]
    for suffix in ("", "-suit"):
        if suffix:
            show_suit_only()
        cells = {}
        for col, row, angle, pose in frames:
            c.root.rotation_euler.z = math.radians(angle)
            c.pose(**pose)
            cells[col, row] = suit_mask(pose.get("ash", 0)) if suffix else shot()
        save(cells, 9, 5, os.path.join(OUT, f"{name}{suffix}.webp"))

if not PREVIEW and only in (None, "field"):
    cells = {(0, 0): carpet((98, 124, 140), 1), (1, 0): carpet((82, 105, 124), 2)}
    for col, build in enumerate(FIELD):
        if build:
            materials.clear()
            set_up_scene(60)
            build()
            cells[col, 0] = shot()
    save(cells, len(FIELD), 1, os.path.join(OUT, "field.webp"))

if not PREVIEW and only in (None, "hero"):
    save({(0, 0): hero()}, 1, 1, os.path.join(OUT, "hero.webp"))
