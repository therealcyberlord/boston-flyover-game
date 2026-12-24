"""Render the film's sky as one wrap-around picture (half brightness, so highlights fit in a JPEG).
  Blender -b boston_park.blend --python-exit-code 1 -P tools/export_sky.py -- <project folder>
"""
import bpy, sys, math
OUT = sys.argv[sys.argv.index('--') + 1] + '/data/photos/sky.jpg'
s = bpy.data.scenes.new('Sky'); s.world = bpy.context.scene.world; s.render.engine = 'CYCLES'
s.cycles.device = 'CPU'; s.cycles.samples = 4; s.cycles.use_denoising = False
c = bpy.data.objects.new('SkyCam', bpy.data.cameras.new('SkyCam')); s.collection.objects.link(c); s.camera = c
c.data.type = 'PANO'; c.data.panorama_type = 'EQUIRECTANGULAR'; c.location = (0, 0, 200); c.rotation_euler = (math.pi / 2, 0, 0)
r = s.render; r.resolution_x, r.resolution_y, r.resolution_percentage = 4096, 2048, 100
s.view_settings.view_transform = 'Standard'; s.view_settings.look = 'None'; s.view_settings.exposure = -1
r.image_settings.file_format = 'JPEG'; r.image_settings.quality = 88; r.filepath = OUT
bpy.ops.render.render(write_still=True, scene=s.name)
print('SKY_OK haze', {k: [round(x, 3) for x in v] for k, v in bpy.context.scene['haze'].items()})
