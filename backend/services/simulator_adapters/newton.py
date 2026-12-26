from __future__ import annotations

from backend.models.simulator_runtime import (
    SIMULATOR_NEWTON_ID,
    SimulatorDependencySpec,
    SimulatorWorkspacePrepareRequest,
)
from backend.services.simulator_adapters.params import (
    NEWTON_SCENE_PARAMS,
    NEWTON_WORKSPACE_PROCESS_PARAMS,
)
from backend.services.simulator_adapters.plugin import DirectUrdfSimulatorPlugin
from backend.services.simulator_adapters.workspace_check_spec import (
    PreparedWorkspaceCommand,
    _prepare_direct_urdf_command,
)
from backend.services.simulator_adapters.workspace_expectations import WorkspaceExpectations


class NewtonPlugin(DirectUrdfSimulatorPlugin):
    simulator_id = SIMULATOR_NEWTON_ID
    label = "Newton"
    robot_asset_format = "urdf"
    transfer_strategy = "direct"
    workspace_target = True
    include_in_parity = False
    workspace_process = NEWTON_WORKSPACE_PROCESS_PARAMS
    scene_params = NEWTON_SCENE_PARAMS
    dependencies = (
        SimulatorDependencySpec(name="newton", import_name="newton"),
        SimulatorDependencySpec(name="yourdfpy", import_name="yourdfpy"),
        SimulatorDependencySpec(name="trimesh", import_name="trimesh"),
    )

    def build_check_command(
        self,
        request: SimulatorWorkspacePrepareRequest,
        expectations: WorkspaceExpectations,
    ) -> PreparedWorkspaceCommand:
        prepared = self.prepare_workspace_package(request)
        return _prepare_direct_urdf_command(
            prepared,
            simulator_id=self.simulator_id,
            workspace_process=self.workspace_process,
            object_marker=f"world_objects={expectations.object_count}",
            extra_expected_markers=("newton_step=1",),
            expectations=expectations,
            expected_report_path=prepared.workspace_dir / "artifacts" / "report.json",
        )
