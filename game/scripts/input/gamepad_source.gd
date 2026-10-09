class_name GamepadSource
extends InputSource
## Polls one gamepad. Left stick steers; right/left triggers are throttle/brake; the
## face buttons mirror handbrake and nitro.

var device := 0
var enabled := true
var deadzone := 0.15


func _init(new_device: int = 0) -> void:
	device = new_device


func update(input: PlayerInput, _delta: float) -> void:
	if not enabled:
		input.clear()
		return
	var raw_steer := Input.get_joy_axis(device, JOY_AXIS_LEFT_X)
	input.steer = 0.0 if absf(raw_steer) < deadzone else raw_steer
	var trigger_throttle := Input.get_joy_axis(device, JOY_AXIS_TRIGGER_RIGHT)
	var trigger_brake := Input.get_joy_axis(device, JOY_AXIS_TRIGGER_LEFT)
	var button_throttle := 1.0 if Input.is_joy_button_pressed(device, JOY_BUTTON_A) else 0.0
	var button_brake := 1.0 if Input.is_joy_button_pressed(device, JOY_BUTTON_B) else 0.0
	input.throttle = maxf(trigger_throttle, button_throttle)
	input.brake = maxf(trigger_brake, button_brake)
	input.handbrake = Input.is_joy_button_pressed(device, JOY_BUTTON_X)
	input.nitro = Input.is_joy_button_pressed(device, JOY_BUTTON_Y)
