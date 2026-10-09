class_name PhoneInputSource
extends InputSource
## InputSource fed by relay `input` messages. Stale packets (lower `t` than the last one
## applied) are dropped, per docs/PROTOCOL.md §4.3.

var steer := 0.0
var throttle := 0.0
var brake := 0.0
var handbrake := false
var nitro := false

var _last_t := -1


func reset() -> void:
	steer = 0.0
	throttle = 0.0
	brake = 0.0
	handbrake = false
	nitro = false
	_last_t = -1


## Returns true if the message was fresh and applied.
func set_from_message(data: Dictionary) -> bool:
	var t := int(data.get("t", 0))
	if t < _last_t:
		return false
	_last_t = t
	steer = clampf(float(data.get("steer", 0.0)), -1.0, 1.0)
	throttle = clampf(float(data.get("throttle", 0.0)), 0.0, 1.0)
	brake = clampf(float(data.get("brake", 0.0)), 0.0, 1.0)
	handbrake = bool(data.get("handbrake", false))
	nitro = bool(data.get("nitro", false))
	return true


func update(input: PlayerInput, _delta: float) -> void:
	input.steer = steer
	input.throttle = throttle
	input.brake = brake
	input.handbrake = handbrake
	input.nitro = nitro
