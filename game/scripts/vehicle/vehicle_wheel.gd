class_name VehicleWheel
extends RefCounted
## Per-wheel state for the raycast vehicle. Pure data; Vehicle owns the simulation.

var position := Vector3.ZERO      # local hub position (Y up, -Z forward)
var radius := 0.34
var steerable := false
var powered := false
var is_rear := false

# Updated every physics step.
var grounded := false
var compression := 0.0            # metres the suspension is compressed
var load := 0.0                   # normal force in newtons
var contact_point := Vector3.ZERO
var contact_normal := Vector3.UP
var hub_world := Vector3.ZERO       # hub position in world space this step

# Visual node created by Vehicle.
var mesh: Node3D
