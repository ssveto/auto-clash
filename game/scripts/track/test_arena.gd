class_name TestArena
extends Node3D
## Placeholder Phase 1 arena: flat ground, ramps, perimeter walls and an oval of barriers.
## Built in code from static boxes so it needs no authored scene or content files.

const SPAWN_POINTS := [
	Vector3(0.0, 0.6, 0.0),
	Vector3(4.0, 0.6, 0.0),
	Vector3(-4.0, 0.6, 0.0),
	Vector3(8.0, 0.6, 0.0),
]

const TRACK_CENTER := Vector2.ZERO
const TRACK_RX := 70.0
const TRACK_RY := 45.0
const TRACK_HALF_WIDTH := 7.0
const OVAL_SEGMENTS := 40


static func spawn_point(index: int) -> Vector3:
	return SPAWN_POINTS[index % SPAWN_POINTS.size()]


func build() -> void:
	_add_environment()
	_add_box(Vector3(240.0, 1.0, 240.0), Vector3(0.0, -0.5, 0.0), Color(0.24, 0.4, 0.2))
	_add_walls()
	_add_box(Vector3(10.0, 1.0, 8.0), Vector3(25.0, 1.2, -35.0), Color(0.5, 0.5, 0.55), -14.0)
	_add_box(Vector3(10.0, 1.0, 8.0), Vector3(-25.0, 1.2, 35.0), Color(0.5, 0.5, 0.55), -14.0)
	_add_box(Vector3(14.0, 2.0, 6.0), Vector3(0.0, 1.0, -60.0), Color(1.0, 0.7, 0.2))
	_add_oval()


func _add_environment() -> void:
	var world_env := WorldEnvironment.new()
	var environment := Environment.new()
	environment.background_mode = Environment.BG_SKY
	var sky := Sky.new()
	sky.sky_material = ProceduralSkyMaterial.new()
	environment.sky = sky
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	world_env.environment = environment
	add_child(world_env)

	var light := DirectionalLight3D.new()
	light.rotation_degrees = Vector3(-50.0, -35.0, 0.0)
	light.shadow_enabled = true
	add_child(light)


func _add_walls() -> void:
	var color := Color(0.55, 0.55, 0.6)
	_add_box(Vector3(240.0, 3.0, 1.0), Vector3(0.0, 1.5, -120.0), color)
	_add_box(Vector3(240.0, 3.0, 1.0), Vector3(0.0, 1.5, 120.0), color)
	_add_box(Vector3(1.0, 3.0, 240.0), Vector3(-120.0, 1.5, 0.0), color)
	_add_box(Vector3(1.0, 3.0, 240.0), Vector3(120.0, 1.5, 0.0), color)


func _add_oval() -> void:
	var color := Color(0.8, 0.8, 0.85)
	for ring: float in [-1.0, 1.0]:
		var rx: float = TRACK_RX + ring * TRACK_HALF_WIDTH
		var ry: float = TRACK_RY + ring * TRACK_HALF_WIDTH
		for i in OVAL_SEGMENTS:
			var a0 := TAU * float(i) / float(OVAL_SEGMENTS)
			var a1 := TAU * float(i + 1) / float(OVAL_SEGMENTS)
			var p0 := TRACK_CENTER + Vector2(cos(a0) * rx, sin(a0) * ry)
			var p1 := TRACK_CENTER + Vector2(cos(a1) * rx, sin(a1) * ry)
			var mid := (p0 + p1) * 0.5
			var direction := p1 - p0
			var box := _make_box(
				Vector3(0.6, 1.0, direction.length() + 0.4),
				Vector3(mid.x, 0.5, mid.y),
				color
			)
			box.rotation = Vector3(0.0, atan2(direction.x, direction.y), 0.0)


func _add_box(
	size: Vector3, position: Vector3, color: Color, pitch_deg := 0.0, yaw_deg := 0.0
) -> StaticBody3D:
	var body := _make_box(size, position, color)
	body.rotation_degrees = Vector3(pitch_deg, yaw_deg, 0.0)
	return body


func _make_box(size: Vector3, position: Vector3, color: Color) -> StaticBody3D:
	var body := StaticBody3D.new()
	body.position = position

	var shape := BoxShape3D.new()
	shape.size = size
	var collision := CollisionShape3D.new()
	collision.shape = shape
	body.add_child(collision)

	var mesh_instance := MeshInstance3D.new()
	var mesh := BoxMesh.new()
	mesh.size = size
	mesh_instance.mesh = mesh
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	mesh_instance.material_override = material
	body.add_child(mesh_instance)

	add_child(body)
	return body
