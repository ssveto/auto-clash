class_name StressCity
extends Node3D
## Phase 3B proxy for the OSM city slice.
##
## Builds a deterministic grid of boxes with merged visuals (one MultiMesh draw call) and static
## box colliders, so we can measure the render + physics cost of a small city *before* the real
## OSM converter exists. It is deliberately parameterised (count, area, heights) so complexity can
## be dialled up; when real tracks land, swap this node for the TrackLoader output and keep the
## rest of the bench rig.

var building_count := 0


## count: number of buildings; seed: deterministic layout; area: square metres covered;
## min/max height in metres.
func build(
	count: int,
	rng_seed: int,
	area := 240.0,
	min_height := 8.0,
	max_height := 36.0
) -> void:
	if count <= 0:
		return

	var rng := RandomNumberGenerator.new()
	rng.seed = rng_seed

	var cols := int(ceil(sqrt(float(count))))
	var spacing := area / float(cols)
	var clear_radius := 22.0  # keep spawn area open

	var placements: Array[Transform3D] = []
	var sizes: Array[Vector3] = []

	for iz in cols:
		for ix in cols:
			if placements.size() >= count:
				break
			var x := -area * 0.5 + (float(ix) + 0.5) * spacing
			var z := -area * 0.5 + (float(iz) + 0.5) * spacing
			x += rng.randf_range(-spacing * 0.2, spacing * 0.2)
			z += rng.randf_range(-spacing * 0.2, spacing * 0.2)
			if Vector2(x, z).length() < clear_radius:
				continue

			var height := rng.randf_range(min_height, max_height)
			var width := spacing * rng.randf_range(0.5, 0.85)
			var depth := spacing * rng.randf_range(0.5, 0.85)
			var size := Vector3(width, height, depth)
			sizes.append(size)
			placements.append(
				Transform3D(
					Basis.IDENTITY.scaled(size),
					Vector3(x, height * 0.5, z)
				)
			)

	var multimesh := MultiMesh.new()
	multimesh.transform_format = MultiMesh.TRANSFORM_3D
	multimesh.mesh = BoxMesh.new()
	multimesh.instance_count = placements.size()
	for index in placements.size():
		multimesh.set_instance_transform(index, placements[index])

	var visuals := MultiMeshInstance3D.new()
	visuals.name = "StressVisuals"
	visuals.multimesh = multimesh
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(0.62, 0.6, 0.56)
	visuals.material_override = material
	add_child(visuals)

	var body := StaticBody3D.new()
	body.name = "StressCollision"
	add_child(body)
	for index in placements.size():
		var shape := BoxShape3D.new()
		shape.size = sizes[index]
		var collider := CollisionShape3D.new()
		collider.shape = shape
		collider.position = placements[index].origin
		body.add_child(collider)

	building_count = placements.size()
