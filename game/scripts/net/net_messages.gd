class_name NetMessages
extends RefCounted
## Godot mirror of docs/PROTOCOL.md (v1). Keep in sync with relay/src/protocol.ts and the
## controller's src/protocol.ts. The protocol doc is the contract; this file only parses.

const VERSION := 1
const MAX_BYTES := 1024


static func encode(message: Dictionary) -> String:
	message["v"] = VERSION
	return JSON.stringify(message)


## Returns an empty Dictionary if the frame is oversized, not JSON, or the wrong version.
static func parse(text: String) -> Dictionary:
	if text.to_utf8_buffer().size() > MAX_BYTES:
		return {}
	var data: Variant = JSON.parse_string(text)
	if typeof(data) != TYPE_DICTIONARY:
		return {}
	var message: Dictionary = data
	if message.get("v", -1) != VERSION:
		return {}
	if not message.has("type"):
		return {}
	return message
