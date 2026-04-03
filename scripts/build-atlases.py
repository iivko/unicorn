#!/usr/bin/env python3
"""Build a single sprite atlas per character from individual frame PNGs.

Each atlas is a grid: rows = animation states (in character.json key order),
columns = frames.  The atlas metadata (row indices, frame size) is written
back into character.json so the runtime can slice frames at draw time.

Individual frame PNGs are deleted after a successful build.
"""

import json, os, sys
from PIL import Image

CHARS_DIR = os.path.join(os.path.dirname(__file__), '..', 'assets', 'characters')

def build_atlas(char_id):
    char_dir = os.path.join(CHARS_DIR, char_id)
    json_path = os.path.join(char_dir, 'character.json')
    with open(json_path) as f:
        char = json.load(f)

    anims = char['animations']  # ordered dict in Python 3.7+
    anim_names = list(anims.keys())
    max_frames = max(a['frames'] for a in anims.values())

    # Detect frame size from the first available PNG
    sample = None
    for name in anim_names:
        p = os.path.join(char_dir, f'{name}_0.png')
        if os.path.exists(p):
            sample = Image.open(p)
            break
    if sample is None:
        print(f'  {char_id}: no frame PNGs found, skipping')
        return

    fw, fh = sample.size
    sample.close()

    atlas_w = fw * max_frames
    atlas_h = fh * len(anim_names)
    atlas = Image.new('RGBA', (atlas_w, atlas_h), (0, 0, 0, 0))

    rows = {}
    frame_files = []

    for row, name in enumerate(anim_names):
        rows[name] = row
        for col in range(anims[name]['frames']):
            p = os.path.join(char_dir, f'{name}_{col}.png')
            if os.path.exists(p):
                frame = Image.open(p)
                atlas.paste(frame, (col * fw, row * fh))
                frame.close()
                frame_files.append(p)

    atlas_path = os.path.join(char_dir, 'atlas.png')
    atlas.save(atlas_path, 'PNG', optimize=True)
    atlas.close()

    # Write atlas metadata into character.json
    char['atlas'] = {
        'file': 'atlas.png',
        'rows': rows,
        'frameWidth': fw,
        'frameHeight': fh,
        'cols': max_frames,
    }
    with open(json_path, 'w') as f:
        json.dump(char, f, indent=2)

    # Delete individual frame PNGs
    for p in frame_files:
        os.remove(p)

    print(f'  {char_id}: {len(anim_names)} anims, {len(frame_files)} frames -> atlas {atlas_w}x{atlas_h}')


def main():
    manifest_path = os.path.join(CHARS_DIR, 'manifest.json')
    with open(manifest_path) as f:
        manifest = json.load(f)

    print('Building sprite atlases...')
    for char_id in manifest['characters']:
        build_atlas(char_id)
    print('Done.')


if __name__ == '__main__':
    main()
