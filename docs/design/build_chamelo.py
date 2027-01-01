"""Build with Blender 4.3 (bpy). Model coordinates follow the approved sheet.

The forward-facing UVs use the front portrait, the moving lid shells use the
wink study. The other views guide the depth of the muzzle and scalloped crest.
"""
from math import cos, sin, pi, sqrt, exp, hypot
from pathlib import Path

import sys
import bpy
from mathutils import Vector

design = Path(__file__).resolve().parent
public = design.parents[1] / 'apps/web/public'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
tau = 2 * pi
scale = 140
frame_width = 618

# Measure positions in the front portrait, with depth towards the viewer.
def xyz(x, y, depth):
    return ((x - 280) / scale, -depth / scale, (307 - y) / scale)


rig = bpy.data.objects.new('Chamelo', bpy.data.armatures.new('Face rig'))
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
# Recess the tracking eye so its sclera stays behind the outer fold on turns.
eye = (442, 261, 110)
eth = (129, 261, 119)
for name, pos in [('Head', (280, 307, 0)), ('Gaze', eye), ('Ether', eth),
                  ('UpperLid', eth), ('LowerLid', eth)]:
    bone = rig.data.edit_bones.new(name)
    bone.head = xyz(*pos)
    bone.tail = bone.head + Vector((0, 0, .25))
    if name != 'Head':
        bone.parent = rig.data.edit_bones['Head']
bpy.ops.object.mode_set(mode='OBJECT')
rig.data.display_type = 'STICK'

# The concept artist's lighting is already present in the texture. An unlit
# material keeps the colors unchanged across Blender and the browser.
sheet = bpy.data.images.load(str(design / 'chamelo-character-reference.png'))
sheet.pack()
material = bpy.data.materials.new('Chamelo | painted studio lighting')
material.use_nodes = True
nodes = material.node_tree.nodes
nodes.clear()
texture = nodes.new('ShaderNodeTexImage')
texture.image = sheet
emission = nodes.new('ShaderNodeEmission')
output = nodes.new('ShaderNodeOutputMaterial')
texture.location.x = -400
output.location.x = 240
links = material.node_tree.links
links.new(texture.outputs['Color'], emission.inputs['Color'])
links.new(emission.outputs[0], output.inputs['Surface'])

verts, faces, weights, uvs = [], [], [], []


def grid(surface, nu, nv, bone='Head'):
    base = len(verts)
    for j in range(nv+1):
        for i in range(nu+1):
            position, (px, py) = surface(i/nu, j/nv)
            verts.append(xyz(*position))
            weights.append(bone)
            uvs.append((px/sheet.size[0], 1-py/sheet.size[1]))
            if i and j:
                a = base + j*(nu+1)+i
                faces.append((a-nu-2, a-nu-1, a, a-1))


def profile(keys, t):
    """Smooth a sequence of evenly spaced measured cross-sections."""
    i = min(int(t*(len(keys)-1)), len(keys)-2)
    f = t*(len(keys)-1)-i
    a, b, c, d = (keys[max(0, min(k, len(keys)-1))] for k in range(i-1, i+3))
    return b + .5*f*(c-a + f*(2*a-5*b+4*c-d + f*(3*(b-c)+d-a)))


def bell(t):
    return exp(-t*t)


def skull(u, v, back=False):
    angle = pi*(u-.5) + (pi if back else 0)
    # Cross sections sample the jaw, cheek line, temples and curved brow.
    width = profile([0, 74, 117, 151, 177, 195, 205, 207, 207, 205,
                     197, 180, 156, 120, 78, 0], v)
    y = profile([514, 496, 472, 445, 417, 389, 359, 327, 299, 263,
                 221, 189, 170, 161, 158, 157], v)
    dx = sin(angle)*width
    x = 280+dx
    c = cos(angle)
    # A pronounced brow above each socket, with a shallow valley in between.
    y -= 23*bell((abs(dx)-119)/57)*bell((y-158)/46)
    depth = profile([0, 79, 116, 142, 158, 173, 170, 162, 151, 132,
                     106, 85, 63, 40, 24, 0], v)*c
    if c > 0:
        lip = 384 - 24*(dx/158)**2 + 6*bell(dx/28)
        depth += c**2 * (42*bell((y-370)/65) + 10*bell((y-lip)/8)
                        - 5*bell((y-lip-11)/6) + 6*bell((y-351)/15)*bell(dx/32))
        depth -= 45*bell((abs(dx)-152)/64)*bell((y-260)/82)
        depth += 5*bell((abs(dx)-22-(337-y)*.47)/10)*bell((y-249)/102)
    if back:
        # Separate UV island: profile scales on the back, no interpolation
        # across the space between the two views on the reference sheet.
        return (x, y, depth), (1135+depth*.42, 288+(y-300)*.54)

    # Under the turrets continue the socket's green folds, never a second iris.
    px, py = x, y
    for cx, cy, _ in (eth, eye):
        r = hypot(x-cx, y-cy)
        if r < 63:
            px, py = cx+63*(x-cx)/max(.01,r), cy+63*(y-cy)/max(.01,r)
    if c < .28:
        edge = 1-c/.28
        px = 280 + (px-280)*(1-.025*edge)
        if y > 395:
            px = 280+(px-280)*(1-.045*edge)
            py -= 3*edge
    if y < 190 and abs(dx) > 72:
        py = max(py, 139 + .006*(abs(dx)-120)**2)
    return (x, y, depth), (px, py)


grid(skull, 80, 90)
grid(lambda u, v: skull(u, v, True), 48, 90)


def crest(u, v):
    angle = tau*u
    z = 8 - 179*v
    h = profile([156, 114, 99, 110, 134, 138, 160, 185, 205], v)
    x = 282 + 95*sin(angle)*sin(pi*v)**.26
    # Broad central lobe and two smaller shoulders.
    offset = abs(x-282)
    y = h + 28*(1-cos(angle)) + 24*(1-bell(offset/25)) + 18*max(0,(offset-52)/30)**2
    return (x, y, z), (x, max(y, 101+30*(1-bell(offset/24))))


grid(crest, 56, 48)


def socket(u, v):
    angle = tau*u
    # Nested rounded folds surround the spherical eye. The outside fold
    # climbs above the eye and joins the brow at the temple.
    radius = profile([53.8, 55, 60, 65, 69, 72, 78, 82, 84, 79, 64, 0], v)
    z = profile([140, 151, 156, 149, 137, 140, 132, 114, 88, 60, 33, 21], v)
    outer = min(1, v*1.55)**2
    dx = radius*cos(angle)
    dy = radius*sin(angle)*(1 + outer*(.13 - .13*sin(angle)))
    x = cx + dx*(.95 if cx > 280 else 1)
    if cx > 280:
        x -= 9*outer
    y = cy + dy
    # Continue the outer ring around the temple without sampling the backdrop.
    inner = max(0, 57-radius) if v < .2 else 0
    factor = 1 - .053*min(1, max(0, (v-.52)/.19))
    px = cx + (x-cx)*factor + inner*cos(angle)
    py = cy + dy*factor + inner*sin(angle)
    if v > .69:
        px = cx + 66*cos(angle)
        py = cy + 75*sin(angle)
    if center == eye:
        # Ease the rim over the globe, slightly farther at the upper lid.
        # Keep its original UVs so the shaded edge follows the new aperture.
        if v < .25:
            blend = (1 - v/.25)**2
            px = cx + (57.5 + 5.5 * (1-blend)) * cos(angle)
            py += (cy + 56.5*sin(angle) - py)*blend
        rim = bell(v/.16)
        x -= 2*cos(angle)*rim
        y += (1.2 - 5*sin(angle))*rim
        z -= 9*bell(v/.065)
    return (x,y,z), (px,py)


def globe(u, v):
    a, b = tau*(u-.5), pi*(v-.5)
    x, y, z = 59*cos(b)*sin(a), 59*sin(b), 59*cos(b)*cos(a)
    if center == eye:
        # Keep the soft ivory-to-shadow gradient fixed to the socket as the pupil moves.
        r = hypot(x, y)
        shade = min(53, 31 + 22*(r/51)**3 + y*.08)
        return (cx+x, cy+y, cz+z), (cx-shade, cy)
    # Extend the ivory part of the eye around the sides, behind the folds.
    k = min(1, 51/max(.1,hypot(x,y)))
    return (cx+x,cy+y,cz+z), (cx+x*k,cy+y*k)


for center, control in [(eye,'Gaze'), (eth,'Ether')]:
    cx, cy, cz = center
    grid(socket, 84, 44)
    if center == eye:
        grid(globe, 64, 40)
    else:
        grid(globe, 64, 40, control)


def pupil(u, v):
    # A close-fitting spherical cap lets the gaze move without carrying
    # the highlight along the outer rim of the eye.
    a = tau*u
    dx = 24.3*v*cos(a)
    dy = 25.5*v*sin(a)
    x, y = dx-2.5, dy-2
    return (eye[0]+x, eye[1]+y, eye[2]+sqrt(59.45**2-x*x-y*y)), (eye[0]+x,eye[1]+y)


grid(pupil, 48, 12, 'Gaze')


# The two shells close on the same plane, just below the centre of the eye.
# At contact their UVs reconstruct the reference wink, including its crease.
def lid(u, v):
    a, b = tau*u, pi*v/2
    x, y, z = 63*cos(a)*cos(b), sign*63*sin(b), 63*sin(a)*cos(b)
    tilt = -sign*1.24
    dy = -y*cos(tilt) + z*sin(tilt)
    dz = z*cos(tilt) + y*sin(tilt)
    return (eth[0]+x,eth[1]+dy,eth[2]+dz), (838+.69*x,729-.68*y+.052*abs(x))


for sign, name in [(1,'UpperLid'), (-1,'LowerLid')]:
    grid(lid, 64, 22, name)

mesh = bpy.data.meshes.new('Chamelo sculpt')
mesh.from_pydata(verts, [], faces)
obj = bpy.data.objects.new('Chamelo head', mesh)
scene.collection.objects.link(obj)
obj.parent = rig
mesh.materials.append(material)
uv = mesh.uv_layers.new()
for poly in mesh.polygons:
    poly.use_smooth = True
    for loop in poly.loop_indices:
        uv.data[loop].uv = uvs[mesh.loops[loop].vertex_index]
for bone in rig.data.bones:
    group = obj.vertex_groups.new(name=bone.name)
    group.add([i for i,w in enumerate(weights) if w==bone.name], 1, 'REPLACE')
obj.modifiers.new('Facial rig','ARMATURE').object = rig
bpy.context.view_layer.objects.active = obj
rig.select_set(False)
obj.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.normals_make_consistent(inside=False)
bpy.ops.object.mode_set(mode='OBJECT')
scene.render.fps = 30
scene.frame_end = 120
for name, angle in [('UpperLid',1.36), ('LowerLid',-1.12)]:
    bone = rig.pose.bones[name]
    bone.rotation_mode = 'XYZ'
    for frame,amount in [(1,0),(38,0),(41,1),(43,1),(49,0),(120,0)]:
        bone.rotation_euler.x = angle*amount
        bone.keyframe_insert(data_path='rotation_euler',frame=frame)
rig.animation_data.action.name = 'Ethereum wink'
scene.frame_set(1)
scene.view_settings.view_transform = 'Standard'
scene.render.engine = 'CYCLES'
scene.render.film_transparent = True
scene.cycles.samples = 5
scene.cycles.use_denoising = False
scene.render.resolution_x = scene.render.resolution_y = frame_width
camera = bpy.data.objects.new('Portrait',bpy.data.cameras.new('Portrait'))
scene.collection.objects.link(camera)
camera.location = (0,-10,0)
camera.rotation_euler = (pi/2,0,0)
camera.data.type = 'ORTHO'
camera.data.ortho_scale = frame_width/scale
scene.camera = camera
bpy.ops.wm.save_as_mainfile(filepath=str(design/'chamelo.blend'),compress=True)
bpy.ops.export_scene.gltf(filepath=str(public/'models/chamelo.glb'), export_format='GLB',
                          export_image_format='JPEG', export_jpeg_quality=96,
                          export_yup=True, export_force_sampling=True)

# Keep the independent Meet Chamelo portrait and icon unless explicitly requested.
if '--stills' in sys.argv:
    # Render matching transparent stills for the loading state and small marks.
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.quality = 96
    for frame, name in [(1, 'portrait'), (42, 'wink')]:
        scene.frame_set(frame)
        scene.render.filepath = str(public / f'images/chamelo-{name}.webp')
        bpy.ops.render.render(write_still=True)

    # Archive the optional 3D icon with the model, separate from the 2D app logo.
    scene.frame_set(1)
    scene.render.resolution_x = scene.render.resolution_y = 128
    camera.data.ortho_scale = 486/scale
    scene.render.image_settings.file_format = 'PNG'
    scene.render.filepath = str(design / 'chamelo-3d-icon.png')
    bpy.ops.render.render(write_still=True)
