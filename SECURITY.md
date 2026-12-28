# Security

This plugin runs inside Homebridge on a home network and can hold map API keys, so reports are taken seriously and answered.

## Reporting a problem

Please do not open a public issue for a vulnerability. Use GitHub's private reporting instead: on this repository, open **Security**, then **Report a vulnerability**. Include what you found, how to reproduce it, and what an attacker could do with it.

You should hear back within a week. This is a volunteer project, so a fix may take longer than that, but you will be told what is happening.

## What counts

- A way for data from the receiver, a map tile, a weather reply or an aircraft lookup to run code or read files on the Homebridge machine.
- A way for the audio or tile settings to reach something other than a network stream (for example a local file or device).
- Leaks of an API key or of the configured location into a log line, an error message or a request to a service that does not need it.

## What to know about the design

- The plugin only makes outgoing requests: to the receiver you configure and to the outside services listed in the README privacy section. It opens no listening ports of its own; the camera stream is served through Homebridge.
- It keeps a tile cache in the Homebridge storage folder and nothing else on disk.
