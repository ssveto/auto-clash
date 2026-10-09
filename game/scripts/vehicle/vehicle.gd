class_name Vehicle
extends RigidBody3D
## Arcade car on a RigidBody3D with four raycast wheels.
##
## Deliberately NOT VehicleBody3D: raycast suspension is easier to tune for arcade handling
## and keeps the physics deterministic. The car reads only `player_input`; it has no idea
## whether that comes from a keyboard, a gamepad or a phone.
##
## Forward is -Z. Placeholder visuals and collision are built in code so this works before
## the Phase 3 content loaders exist.

@export var tuning: VehicleTuning
@export var player_input: PlayerInput

var wheels: Array[VehicleWheel] = []

var _steer := 0.0
var _prev_compression := PackedFloat32Array()
var _empty_input := PlayerInput.new()


func _ready() -> void:
	if tuning == null:
		tuning = VehicleTuning.new()
	mass = tuning.mass
	center_of_mass_mode = RigidBody3D.CENTER_OF_MASS_MODE_CUSTOM
	center_of_mass = tuning.center_of_mass
	can_sleep = false
	_build_wheels()
	_build_body()
	_build_visuals()
	_prev_compression.resize(wheels.size())


func _physics_process(delta: float) -> void:
	var input := player_input if player_input != null else _empty_input
	_steer = _smooth_steer(input.steer, delta)
	var space := get_world_3d().direct_space_state
	_simulate_wheels(space, delta)
	_apply_tire_forces(input, delta)
	_apply_downforce()
	_update_wheel_visuals()


func speed_kmh() -> float:
	return linear_velocity.length() * 3.6


func grounded_wheel_count() -> int:
	var count := 0
	for wheel in wheels:
		if wheel.grounded:
			count += 1
	return count


func _build_wheels() -> void:
	_add_wheel(tuning.wheel_fl, true)
	_add_wheel(tuning.wheel_fr, true)
	_add_wheel(tuning.wheel_rl, false)
	_add_wheel(tuning.wheel_rr, false)


func _add_wheel(pos: Vector3, front: bool) -> void:
	var wheel := VehicleWheel.new()
	wheel.position = pos
	wheel.radius = tuning.wheel_radius
	wheel.is_rear = not front
	wheel.steerable = front and tuning.front_wheel_steering
	wheel.powered = (not front) or tuning.all_wheel_drive
	wheels.append(wheel)


func _build_body() -> void:
	var shape := BoxShape3D.new()
	shape.size = tuning.body_size
	var collision := CollisionShape3D.new()
	collision.shape = shape
	collision.position = Vector3(0.0, tuning.body_size.y * 0.5, 0.0)
	add_child(collision)


func _build_visuals() -> void:
	var body := MeshInstance3D.new()
	body.name = "Body"
	var body_mesh := BoxMesh.new()
	body_mesh.size = tuning.body_size
	body.mesh = body_mesh
	body.position = Vector3(0.0, tuning.body_size.y * 0.5, 0.0)
	add_child(body)

	var names := ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"]
	for i in wheels.size():
		var wheel := wheels[i]
		var hub := Node3D.new()
		hub.name = names[i]
		var mesh_instance := MeshInstance3D.new()
		var cylinder := CylinderMesh.new()
		cylinder.top_radius = wheel.radius
		cylinder.bottom_radius = wheel.radius
		cylinder.height = tuning.wheel_width
		mesh_instance.mesh = cylinder
		mesh_instance.rotation_degrees = Vector3(0.0, 0.0, 90.0)
		hub.add_child(mesh_instance)
		hub.position = wheel.position
		add_child(hub)
		wheel.mesh = hub


func _smooth_steer(target: float, delta: float) -> float:
	var speed := linear_velocity.length()
	var factor := clampf(1.0 - speed / tuning.steer_speed_limit, tuning.min_steer_factor, 1.0)
	var desired := target * deg_to_rad(tuning.max_steer_deg) * factor
	return lerpf(_steer, desired, clampf(tuning.steer_response * delta, 0.0, 1.0))


func _simulate_wheels(space: PhysicsDirectSpaceState3D, delta: float) -> void:
	var up := global_transform.basis.y
	var down := -up
	for i in wheels.size():
		var wheel := wheels[i]
		wheel.hub_world = to_global(wheel.position)
		var ray_length := tuning.suspension_rest + wheel.radius
		var query := PhysicsRayQueryParameters3D.create(
			wheel.hub_world, wheel.hub_world + down * ray_length
		)
		query.exclude = [get_rid()]
		var hit := space.intersect_ray(query)
		if hit.is_empty():
			wheel.grounded = false
			wheel.compression = 0.0
			wheel.load = 0.0
			continue

		var distance: float = wheel.hub_world.distance_to(hit.position)
		var compression := ray_length - distance
		if compression <= 0.0:
			wheel.grounded = false
			wheel.load = 0.0
			continue

		wheel.grounded = true
		wheel.compression = compression
		wheel.contact_point = hit.position
		wheel.contact_normal = hit.normal

		var spring := tuning.suspension_stiffness * compression
		var compression_velocity := (compression - _prev_compression[i]) / maxf(delta, 0.0001)
		var damper := tuning.suspension_damping * compression_velocity
		var force := clampf(spring + damper, 0.0, tuning.max_suspension_force)
		wheel.load = force
		_prev_compression[i] = compression
		apply_force(up * force, wheel.contact_point - global_position)


func _apply_tire_forces(input: PlayerInput, delta: float) -> void:
	var up := global_transform.basis.y
	var forward := -global_transform.basis.z
	for wheel in wheels:
		if not wheel.grounded:
			continue
		var normal := wheel.contact_normal
		var steer_angle := _steer if wheel.steerable else 0.0
		var wheel_forward := forward.rotated(up, steer_angle)
		var projected := wheel_forward - normal * wheel_forward.dot(normal)
		if projected.length_squared() < 0.0001:
			projected = forward - normal * forward.dot(normal)
		var fwd := projected.normalized()
		var side := fwd.cross(normal).normalized()

		var contact_velocity := linear_velocity + angular_velocity.cross(wheel.contact_point - global_position)
		var v_long := contact_velocity.dot(fwd)
		var v_lat := contact_velocity.dot(side)
		var max_friction := maxf(wheel.load * tuning.friction_coefficient, 1.0)

		# Lateral grip: try to cancel sideways velocity, but never exceed the friction circle.
		var grip := tuning.lateral_friction
		if wheel.is_rear and input.handbrake:
			grip *= tuning.handbrake_grip
		var lateral_impulse := -v_lat * (mass * 0.25) * grip
		var lateral_force := clampf(lateral_impulse / maxf(delta, 0.0001), -max_friction, max_friction)
		apply_force(side * lateral_force, wheel.contact_point - global_position)

		# Longitudinal: engine, reverse, brakes and handbrake.
		var long_force := 0.0
		if wheel.powered and input.throttle > 0.0:
			long_force += tuning.engine_force * input.throttle
			if input.nitro:
				long_force *= tuning.nitro_multiplier
		elif wheel.powered and input.brake > 0.0 and v_long < tuning.reverse_threshold:
			long_force -= tuning.reverse_force * input.brake

		if input.brake > 0.0 and v_long > tuning.reverse_threshold:
			long_force -= signf(v_long) * tuning.brake_force * input.brake

		if wheel.is_rear and input.handbrake and absf(v_long) > 0.25:
			long_force -= signf(v_long) * tuning.handbrake_force

		if v_long > tuning.max_speed:
			long_force = minf(long_force, 0.0)

		var long_cap := max_friction * 1.5
		long_force = clampf(long_force, -long_cap, long_cap)
		apply_force(fwd * long_force, wheel.contact_point - global_position)


func _apply_downforce() -> void:
	if tuning.downforce <= 0.0:
		return
	var speed := linear_velocity.length()
	apply_central_force(-global_transform.basis.y * tuning.downforce * speed)


func _update_wheel_visuals() -> void:
	for wheel in wheels:
		if wheel.mesh == null:
			continue
		wheel.mesh.position = wheel.position + Vector3(0.0, -wheel.compression, 0.0)
		wheel.mesh.rotation = Vector3(0.0, _steer if wheel.steerable else 0.0, 0.0)
