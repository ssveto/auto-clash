class_name BenchAutoInput
extends InputSource
## Phase 3B: drives a vehicle automatically so the bench cameras move through the scene instead
## of idling. A static scene under-measures culling, LOD and (later) content streaming, so the
## bench should be run with `drive=1` for the numbers that matter.

var _phase := 0.0
var _throttle := 0.85
var _elapsed := 0.0


func _init(phase := 0.0, throttle := 0.85) -> void:
	_phase = phase
	_throttle = throttle


func update(input: PlayerInput, delta: float) -> void:
	_elapsed += delta
	input.throttle = _throttle
	input.brake = 0.0
	input.steer = sin(_elapsed * 0.6 + _phase) * 0.5
	input.handbrake = false
	input.nitro = false
