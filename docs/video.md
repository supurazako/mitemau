# Video encoding

Both the camera and screen-share tracks use H.264 High profile, level 4.2
(`avc1.64002A`). Level 4.2 is required for 1920x1080 at 60fps; the previous
Baseline level 3.1 stream was limited to 720p30. If the encoder cannot provide
High 4.2, the sender falls back to Main or Baseline 4.2; the viewer decoder still
announces High 4.2 and reads the lower-profile stream through its SPS/PPS.

## Camera

The studio offers a camera-quality selector. Each option requests the closest
capture mode the camera supports, then derives the encoder from the track's
actual settings:

| Option | Capture target | Bitrate target |
|---|---|---|
| Auto (best) | 1920x1080 @ 60fps | up to 5 Mbps |
| FHD 60fps | 1920x1080 @ 60fps | 5 Mbps |
| FHD 30fps | 1920x1080 @ 30fps | 3 Mbps |
| HD 60fps | 1280x720 @ 60fps | 2.5 Mbps |
| HD 30fps | 1280x720 @ 30fps | 1.5 Mbps |

If the camera only delivers 1080p30, 720p60, or another mode, the encoder uses
the delivered dimensions and frame rate and scales the bitrate from the selected
preset rather than forcing an unsupported mode. The studio displays the actual
resolution, frame rate, and target bitrate after the camera starts. A change of
selection takes effect on the next camera start.

Keyframes are sent every two seconds. H.264 uses variable bitrate, so the actual
rate on simple scenes is usually below the target.

## Screen share

Screen capture requests at most 1920x1080 at 30fps and encodes with a 4 Mbps cap.
The bitrate scales with the captured size, with a 1 Mbps floor. Screen content
does not need 60fps; 30fps keeps text and motion responsive without doubling the
upload cost. Keyframes are sent every two seconds.

## Audio

Microphone Opus is 48 kHz mono at 48 kbps. The viewer decoder uses the same
`avc1.64002A` video codec string and draws into an opaque 2D canvas.
