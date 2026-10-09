class_name SplitScreen
extends Control
## Builds 1..4 SubViewportContainers that all share one World3D, so every player sees the
## same physics world from their own camera. Layout adapts to the player count.

var _containers: Array[SubViewportContainer] = []
var _viewports: Array[SubViewport] = []
var _render_scale := 1.0


func setup(world: World3D, cameras: Array[Camera3D], render_scale := 1.0) -> void:
	_render_scale = render_scale
	clear()
	for camera in cameras:
		var container := SubViewportContainer.new()
		container.stretch = true
		container.mouse_filter = Control.MOUSE_FILTER_IGNORE
		add_child(container)

		var viewport := SubViewport.new()
		viewport.world_3d = world
		viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
		viewport.handle_input_locally = false
		viewport.scaling_3d_scale = _render_scale
		container.add_child(viewport)
		viewport.add_child(camera)

		_containers.append(container)
		_viewports.append(viewport)
	_layout(cameras.size())


## 3D render scale per viewport (0.25..2.0). This is the Phase 3B fill-rate knob.
func set_render_scale(render_scale: float) -> void:
	_render_scale = render_scale
	for viewport in _viewports:
		viewport.scaling_3d_scale = render_scale


func render_scale() -> float:
	return _render_scale


func clear() -> void:
	for child in get_children():
		child.queue_free()
	_containers.clear()
	_viewports.clear()


func camera_count() -> int:
	return _viewports.size()


func _layout(count: int) -> void:
	for container in _containers:
		container.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	match count:
		1:
			pass
		2:
			_set_rect(0, 0.0, 0.0, 1.0, 0.5)
			_set_rect(1, 0.0, 0.5, 1.0, 1.0)
		3:
			_set_rect(0, 0.0, 0.0, 1.0, 0.5)
			_set_rect(1, 0.0, 0.5, 0.5, 1.0)
			_set_rect(2, 0.5, 0.5, 1.0, 1.0)
		4:
			_set_rect(0, 0.0, 0.0, 0.5, 0.5)
			_set_rect(1, 0.5, 0.0, 1.0, 0.5)
			_set_rect(2, 0.0, 0.5, 0.5, 1.0)
			_set_rect(3, 0.5, 0.5, 1.0, 1.0)


func _set_rect(index: int, left: float, top: float, right: float, bottom: float) -> void:
	var container := _containers[index]
	container.anchor_left = left
	container.anchor_top = top
	container.anchor_right = right
	container.anchor_bottom = bottom
	container.offset_left = 0.0
	container.offset_top = 0.0
	container.offset_right = 0.0
	container.offset_bottom = 0.0
