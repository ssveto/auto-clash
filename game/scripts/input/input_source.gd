class_name InputSource
extends RefCounted
## Base class for anything that can drive a PlayerInput.
##
## Polling sources (keyboard, gamepad) override update(). A future phone source will
## write the latest network packet instead of polling.


func update(input: PlayerInput, _delta: float) -> void:
	input.clear()
