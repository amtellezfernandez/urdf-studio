from __future__ import annotations

import importlib
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, TypeAlias

from backend.core.paths import BASE_DIR
from backend.models.simulator_runtime import SimulatorId, SimulatorWorkspaceLaunchMode
from backend.services.world_layout_transfer_types import WorldLayoutFrameMap

if TYPE_CHECKING:
    from backend.services.simulator_adapters.plugin import SimulatorPlugin


WORKSPACE_LAUNCH_FRAME_MAP: WorldLayoutFrameMap = "auto"


@dataclass(frozen=True)
class SimulatorWorkspaceProcessParams:
    workspace_root: Path
    module_name: str
    log_name: str
    ready_log_marker: str
    log_tail_chars: int = 4000
    startup_poll_sec: float = 1.0
    ready_timeout_sec: float = 60.0
    post_ready_grace_sec: float = 1.0
    launch_mode: SimulatorWorkspaceLaunchMode = "interactive_viewer"


@dataclass(frozen=True)
class SimulatorFloorParams:
    size_xy_m: tuple[float, float]
    thickness_m: float
    rgba: tuple[float, float, float, float]


@dataclass(frozen=True)
class GenesisControllerGroupParams:
    kp: float
    kv: float
    force_limit: float


@dataclass(frozen=True)
class GenesisControllerPolicyParams:
    name: str
    gripper_name_terms: tuple[str, ...]


@dataclass(frozen=True)
class GenesisViewerFitParams:
    default_center_xyz: tuple[float, float, float]
    default_radius_m: float
    min_radius_m: float
    robot_bounds_half_extent_m: float
    camera_radius_scale_xyz: tuple[float, float, float]
    min_camera_z_m: float
    fov_deg: float
    step_hz: float
    headless_min_steps: int


@dataclass(frozen=True)
class GenesisCameraSensorParams:
    near_m: float
    far_m: float
    gui_max_width_px: int
    gui_max_height_px: int


@dataclass(frozen=True)
class GenesisVisualParams:
    show_camera_helpers: bool
    ambient_light_rgb: tuple[float, float, float]
    background_rgb: tuple[float, float, float]


@dataclass(frozen=True)
class GenesisSceneParams:
    floor: SimulatorFloorParams
    robot_base_z_offset_m: float
    sim_dt_sec: float
    gravity_xyz: tuple[float, float, float]
    arm_controller: GenesisControllerGroupParams
    gripper_controller: GenesisControllerGroupParams
    controller_policy: GenesisControllerPolicyParams
    viewer: GenesisViewerFitParams
    camera_sensor: GenesisCameraSensorParams
    visual: GenesisVisualParams
    enable_collision: bool = True
    enable_self_collision: bool = False
    enable_adjacent_collision: bool = False
    box_box_detection: bool = True
    merge_fixed_links: bool = True
    prioritize_urdf_material: bool = True
    fixed_base: bool = True
    visualization: bool = True


@dataclass(frozen=True)
class MujocoViewerFitParams:
    default_center_xyz: tuple[float, float, float]
    default_radius_m: float
    min_radius_m: float
    distance_scale: float
    min_distance_m: float
    azimuth_deg: float
    elevation_deg: float
    visible_geom_groups: tuple[int, ...]


@dataclass(frozen=True)
class MujocoSceneParams:
    viewer_step_hz: float
    viewer: MujocoViewerFitParams


@dataclass(frozen=True)
class PyBulletViewerFitParams:
    default_center_xyz: tuple[float, float, float]
    default_radius_m: float
    min_radius_m: float
    distance_scale: float
    min_distance_m: float
    yaw_deg: float
    pitch_deg: float


@dataclass(frozen=True)
class MujocoWorkspaceRepairParams:
    min_inertial_mass: float
    min_inertia_diagonal: float
    inertia_shift_attempts: int


@dataclass(frozen=True)
class NewtonSceneParams:
    viewer_step_hz: float
    sim_dt_sec: float
    solver_iterations: int
    enable_self_collision: bool = False
    ignore_inertial_definitions: bool = True


@dataclass(frozen=True)
class PyBulletSceneParams:
    viewer_step_hz: float
    gravity_xyz: tuple[float, float, float]
    robot_base_position_xyz: tuple[float, float, float]
    robot_base_orientation_xyzw: tuple[float, float, float, float]
    camera_near_m: float
    camera_far_m: float
    viewer: PyBulletViewerFitParams


@dataclass(frozen=True)
class BlenderSceneParams:
    workspace_mode: str


SimulatorSceneParams: TypeAlias = NewtonSceneParams | GenesisSceneParams | MujocoSceneParams | PyBulletSceneParams | BlenderSceneParams
SimulatorWorkspaceProcessParamsById: TypeAlias = dict[SimulatorId, SimulatorWorkspaceProcessParams]
SimulatorSceneParamsById: TypeAlias = dict[SimulatorId, SimulatorSceneParams]

_simulator_workspace_process_params_by_id: SimulatorWorkspaceProcessParamsById | None = None
_simulator_scene_params_by_id: SimulatorSceneParamsById | None = None


def _ensure_simulator_plugins_registered() -> None:
    importlib.import_module("backend.services.simulator_adapters")


def _workspace_plugins() -> tuple[SimulatorPlugin, ...]:
    _ensure_simulator_plugins_registered()
    from backend.services.simulator_adapters.plugin import get_workspace_plugins

    return get_workspace_plugins()


GENESIS_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces" / "genesis",
    module_name="backend.scripts.genesis_workspace_prepare",
    log_name="genesis.log",
    ready_log_marker="[genesis-workspace] workspace ready.",
    ready_timeout_sec=120.0,
    post_ready_grace_sec=0.5,
)
MUJOCO_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces",
    module_name="backend.scripts.mujoco_workspace_prepare",
    log_name="mujoco.log",
    ready_log_marker="[mujoco-workspace] workspace ready.",
)
MJLAB_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces" / "mjlab",
    module_name="backend.scripts.mjlab_workspace_prepare",
    log_name="mjlab.log",
    ready_log_marker="[mjlab-workspace] workspace ready.",
)
MJX_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces" / "mjx",
    module_name="backend.scripts.mjx_workspace_prepare",
    log_name="mjx.log",
    ready_log_marker="[mjx-workspace] workspace ready.",
)
NEWTON_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces" / "newton",
    module_name="backend.scripts.newton_workspace_prepare",
    log_name="newton.log",
    ready_log_marker="[newton-workspace] workspace ready.",
    launch_mode="headless_check",
    ready_timeout_sec=180.0,
)
PYBULLET_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces" / "pybullet",
    module_name="backend.scripts.pybullet_workspace_prepare",
    log_name="pybullet.log",
    ready_log_marker="[pybullet-workspace] workspace ready.",
)
BLENDER_WORKSPACE_PROCESS_PARAMS = SimulatorWorkspaceProcessParams(
    workspace_root=BASE_DIR / ".cache" / "simulator-workspaces" / "blender",
    module_name="backend.scripts.blender_workspace_prepare",
    log_name="blender.log",
    ready_log_marker="[blender-workspace] workspace ready.",
    ready_timeout_sec=120.0,
)

GENESIS_SCENE_PARAMS = GenesisSceneParams(
    floor=SimulatorFloorParams(
        size_xy_m=(4.0, 4.0),
        thickness_m=0.08,
        rgba=(0.16, 0.16, 0.16, 0.35),
    ),
    robot_base_z_offset_m=0.004,
    sim_dt_sec=0.01,
    gravity_xyz=(0.0, 0.0, -9.81),
    arm_controller=GenesisControllerGroupParams(
        kp=600.0,
        kv=35.0,
        force_limit=220.0,
    ),
    gripper_controller=GenesisControllerGroupParams(
        kp=700.0,
        kv=42.0,
        force_limit=260.0,
    ),
    controller_policy=GenesisControllerPolicyParams(
        name="joint-name-terms-v1",
        gripper_name_terms=("gripper", "finger", "slide"),
    ),
    viewer=GenesisViewerFitParams(
        default_center_xyz=(0.0, 0.0, 0.4),
        default_radius_m=1.0,
        min_radius_m=0.75,
        robot_bounds_half_extent_m=0.45,
        camera_radius_scale_xyz=(2.6, -2.4, 1.7),
        min_camera_z_m=0.8,
        fov_deg=45.0,
        step_hz=60.0,
        headless_min_steps=5,
    ),
    camera_sensor=GenesisCameraSensorParams(
        near_m=0.01,
        far_m=25.0,
        gui_max_width_px=640,
        gui_max_height_px=480,
    ),
    visual=GenesisVisualParams(
        show_camera_helpers=False,
        ambient_light_rgb=(0.22, 0.22, 0.22),
        background_rgb=(0.06, 0.07, 0.08),
    ),
)
MUJOCO_SCENE_PARAMS = MujocoSceneParams(
    viewer_step_hz=60.0,
    viewer=MujocoViewerFitParams(
        default_center_xyz=(0.0, 0.0, 0.35),
        default_radius_m=0.75,
        min_radius_m=0.35,
        distance_scale=2.4,
        min_distance_m=1.0,
        azimuth_deg=135.0,
        elevation_deg=-28.0,
        visible_geom_groups=(0, 1, 2),
    ),
)
MUJOCO_WORKSPACE_REPAIR_PARAMS = MujocoWorkspaceRepairParams(
    min_inertial_mass=1e-9,
    min_inertia_diagonal=1e-12,
    inertia_shift_attempts=12,
)
NEWTON_SCENE_PARAMS = NewtonSceneParams(
    viewer_step_hz=60.0,
    sim_dt_sec=1.0 / 120.0,
    solver_iterations=8,
)
PYBULLET_SCENE_PARAMS = PyBulletSceneParams(
    viewer_step_hz=60.0,
    gravity_xyz=(0.0, 0.0, -9.81),
    robot_base_position_xyz=(0.0, 0.0, 0.0),
    robot_base_orientation_xyzw=(0.0, 0.0, 0.0, 1.0),
    camera_near_m=0.01,
    camera_far_m=25.0,
    viewer=PyBulletViewerFitParams(
        default_center_xyz=(0.0, 0.0, 0.35),
        default_radius_m=0.75,
        min_radius_m=0.35,
        distance_scale=2.6,
        min_distance_m=1.0,
        yaw_deg=135.0,
        pitch_deg=-30.0,
    ),
)
BLENDER_SCENE_PARAMS = BlenderSceneParams(
    workspace_mode="visual-layout-round-trip-v1",
)


def get_simulator_workspace_process_params_by_id() -> SimulatorWorkspaceProcessParamsById:
    global _simulator_workspace_process_params_by_id
    if _simulator_workspace_process_params_by_id is not None:
        return _simulator_workspace_process_params_by_id

    process_params: SimulatorWorkspaceProcessParamsById = {}
    for plugin in _workspace_plugins():
        workspace_process = plugin.workspace_process
        if workspace_process is not None:
            process_params[plugin.simulator_id] = workspace_process
    _simulator_workspace_process_params_by_id = process_params
    return _simulator_workspace_process_params_by_id


def get_simulator_scene_params_by_id() -> SimulatorSceneParamsById:
    global _simulator_scene_params_by_id
    if _simulator_scene_params_by_id is not None:
        return _simulator_scene_params_by_id

    _simulator_scene_params_by_id = {
        plugin.simulator_id: plugin.scene_params
        for plugin in _workspace_plugins()
        if hasattr(plugin, "scene_params")
    }
    return _simulator_scene_params_by_id


def __getattr__(name: str) -> object:
    if name == "SIMULATOR_WORKSPACE_PROCESS_PARAMS_BY_ID":
        return get_simulator_workspace_process_params_by_id()
    if name == "SIMULATOR_SCENE_PARAMS_BY_ID":
        return get_simulator_scene_params_by_id()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
