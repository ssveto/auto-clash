class_name VehicleTuning
extends Resource
## All vehicle handling numbers in one place. Edit these (or a .tres instance) to change
## the feel without touching vehicle.gd. Used by the placeholder car until the Phase 3
## content loaders build tuning from car.json.

@export_group("Body")
@export var mass := 1200.0
@export var body_size := Vector3(1.9, 0.55, 4.5)
@export var center_of_mass := Vector3(0.0, -0.25, 0.0)

@export_group("Wheels")
@export var wheel_radius := 0.34
@export var wheel_width := 0.25
@export var wheel_fl := Vector3(-0.85, 0.35, -1.35)
@export var wheel_fr := Vector3(0.85, 0.35, -1.35)
@export var wheel_rl := Vector3(-0.85, 0.35, 1.35)
@export var wheel_rr := Vector3(0.85, 0.35, 1.35)
@export var front_wheel_steering := true
@export var all_wheel_drive := false

@export_group("Suspension")
@export var suspension_rest := 0.5
@export var suspension_stiffness := 45000.0
@export var suspension_damping := 4000.0
@export var max_suspension_force := 60000.0

@export_group("Engine")
@export var engine_force := 3200.0
@export var reverse_force := 1800.0
@export var brake_force := 5200.0
@export var handbrake_force := 3500.0
@export var nitro_multiplier := 1.6
@export var max_speed := 55.0
@export var reverse_threshold := 0.5

@export_group("Steering")
@export var max_steer_deg := 30.0
@export var steer_response := 8.0
@export var steer_speed_limit := 45.0
@export var min_steer_factor := 0.35

@export_group("Grip")
@export var friction_coefficient := 1.4
@export var lateral_friction := 1.0
@export var handbrake_grip := 0.35
@export var downforce := 2.0
