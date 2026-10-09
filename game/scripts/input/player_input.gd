class_name PlayerInput
extends Resource
## One player's control state for a single frame.
##
## This is the only thing a Vehicle reads. Keyboard, gamepad and (later) the phone
## network source all fill the same resource, so the game never knows the input origin.

@export_range(-1.0, 1.0) var steer := 0.0
@export_range(0.0, 1.0) var throttle := 0.0
@export_range(0.0, 1.0) var brake := 0.0
@export var handbrake := false
@export var nitro := false


func clear() -> void:
	steer = 0.0
	throttle = 0.0
	brake = 0.0
	handbrake = false
	nitro = false
