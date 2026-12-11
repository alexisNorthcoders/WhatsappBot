# Images

The owner sends an image and gets one high-detail OpenAI vision answer. The caption is the prompt.

## Sub-features

- `image-describe`: no caption → "Describe this image."
- `image-text`: caption `Text` (any case) → "Scan the image and extract the text."
- `image-ask`: any other caption is sent as the prompt.

## How to get to it (user POV)

- Send a photo with no caption, with `Text`, or with a question such as `what colour is the left panel?`.

## Driving it with drive.ts

`--image <file>` turns each message into an image carrying the text as its caption. With no text it sends one image without a caption. Only the media download is faked (it returns the file); the routing, prompt and OpenAI call are real.

Fixtures in `.claude/skills/verify/fixtures/`:

- `math.png` (committed): a blue panel on the left and `12 x 7 = ?` in black on white.
- `serial.jpg` and `serial.txt` (gitignored, only on the Pi): the owner's photo of a serial-number label and the serial it shows. The repo is public, so neither goes in git. Skip this journey when they're missing, and say so.

Journeys:

- **Describe.** `drive --image .claude/skills/verify/fixtures/math.png`. The reply mentions a blue panel and `12 x 7 = ?`.
- **Text.** `drive --image .claude/skills/verify/fixtures/math.png "Text"`. The reply is `12 x 7 = ?`.
- **Ask.** `drive --image .claude/skills/verify/fixtures/math.png "what colour is the left panel?"`. The reply says blue.
- **Serial number.** `drive --image .claude/skills/verify/fixtures/serial.jpg "Text"` and `… "what is the serial number?"`. Each reply contains the contents of `serial.txt` exactly, character for character.

The run's `.log` shows `"type":"imageMessage"` on the `Processing message` line. A reply of `Sorry, there was an error processing your message...` is a failure.
