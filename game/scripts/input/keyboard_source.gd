class_name KeyboardSource
extends InputSource
## Polls raw keys for one of two local layouts. Raw keys are used instead of InputMap
## actions so the bindings are self-contained and remappable from this one table.

enum Layout { WASD, ARROWS }

# [left, right, throttle, brake, handbrake, nitro]
const BINDINGS := {
	Layout.WASD: [KEY_A, KEY_D, KEY_W, KEY_S, KEY_SPACE, KEY_SHIFT],
	Layout.ARROWS: [KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN, KEY_PERIOD, KEY_SLASH],
}

var layout: Layout = Layout.WASD
var enabled := true


func _init(new_layout: Layout = Layout.WASD) -> void:
	layout = new_layout


func update(input: PlayerInput, _delta: float) -> void:
	if not enabled:
		input.clear()
		return
	var keys: Array = BINDINGS[layout]
	input.steer = float(Input.is_key_pressed(keys[1])) - float(Input.is_key_pressed(keys[0]))
	input.throttle = 1.0 if Input.is_key_pressed(keys[2]) else 0.0
	input.brake = 1.0 if Input.is_key_pressed(keys[3]) else 0.0
	input.handbrake = Input.is_key_pressed(keys[4])
	input.nitro = Input.is_key_pressed(keys[5])
