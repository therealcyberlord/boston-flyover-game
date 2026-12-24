#!/bin/sh
# Sharp photos for graphics chips that read ASTC: data/sharp/<tile>.webp to <tile>.ktx, ASTC 6x6 with mipmaps, which the GPU reads as it is. Needs Xcode.
cd "$(dirname "$0")/../data/sharp" || exit
ls *.webp | sed 's/\.webp$//' | xargs -P3 -n1 sh -c '
  t=$(mktemp -d) && sips -s format png "$0.webp" --out "$t/p.png" >/dev/null &&
    xcrun TextureConverter --compression_format=ASTC6x6 --gamma_in=sRGB --gamma_out=sRGB --srgb_format --flip_y \
      --compression_quality=Production --output="$0.ktx" "$t/p.png" >/dev/null
  s=$?; rm -rf "$t"; [ $s = 0 ] || echo FAIL "$0"; exit $s'
