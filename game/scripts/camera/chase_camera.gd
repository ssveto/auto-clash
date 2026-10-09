class_name ChaseCamera
extends Camera3D
## Smooth third-person chase camera with speed-based FOV. One instance per split-screen
## SubViewport, targeting that player's Vehicle.

@export var target: Node3D
@export var distance := 7.0
@export var height := 3.0
@export var look_height := 0.6
@export var position_smoothing := 6.0
@export var fov_smoothing := 4.0
@export var base_fov := 70.0
@export var speed_fov := 18.0
@export var max_speed := 55.0

var _initialised := false


func _physics_process(delta: float) -> void:
	if not is_instance_valid(target):
		return
	var forward := -target.global_transform.basis.z
	var desired := target.global_position - forward * distance + Vector3.UP * height
	if _initialised:
		global_position = global_position.lerp(desired, clampf(position_smoothing * delta, 0.0, 1.0))
	else:
		global_position = desired
		_initialised = true
	var look := target.global_position + Vector3.UP * look_height
	look_at(look, Vector3.UP)

	var speed := 0.0
	if target is Vehicle:
		speed = (target as Vehicle).linear_velocity.length()
	var target_fov := base_fov + speed_fov * clampf(speed / max_speed, 0.0, 1.0)
	fov = lerpf(fov, target_fov, clampf(fov_smoothing * delta, 0.0, 1.0))
