"""Register PromptEnvy's nodes, server routes and queue handlers with ComfyUI."""
from .comfy_nodes import adapters, conditions
from .lora import loras
from .shared import script_settings
from .comfy_nodes.comparison import ComparisonGrid, Sweep
from .comfy_nodes.director import EnvyousClient
from .comfy_nodes.generation_info import EnvyInfo
from .comfy_nodes.identity_edit import EnvyIdentityEdit
from .comfy_nodes.image_traits import EnvyImageTraits
from .comfy_nodes.image_url import EnvyLoadImageURL
from .comfy_nodes.inputs import PromptEnvyInput
from .comfy_nodes.png_metadata import SaveImage
from .comfy_nodes.prompt_node import PromptEnvy, SeedPreview
from .api.prompt_queue import prepare_queue
from .comfy_nodes.seeds import EnvySeed, EnvySeedRepeater
from .comfy_nodes.thief import EnvyThief, ThiefKSampler, ThiefReadKSampler, ThiefReadWidget, ThiefReceiver, ThiefWidget
from .comfy_nodes.triggers import EnvyGo, EnvyTrigger, EnvyTriggerOutput

NODE_CLASS_MAPPINGS = {"EnvyThief": EnvyThief, "EnvyGo": EnvyGo, "EnvyTrigger": EnvyTrigger, "EnvyTriggerOutput": EnvyTriggerOutput,
                       "EnvyThiefWidget": ThiefWidget, "EnvyThiefKSampler": ThiefKSampler,
                       "EnvyThiefReceiver": ThiefReceiver, "EnvyThiefReadWidget": ThiefReadWidget,
                       "EnvyThiefReadKSampler": ThiefReadKSampler,
                       "EnvyLoadImageURL": EnvyLoadImageURL, "EnvyImageTraits": EnvyImageTraits,
                       "EnvyIdentityEdit": EnvyIdentityEdit,
                       "EnvySeedRepeater": EnvySeedRepeater, "EnvyInfo": EnvyInfo,
                       "EnvySeed": EnvySeed, "PromptEnvySeedPreview": SeedPreview,
                       "EnvyousClient": EnvyousClient, "PromptEnvy": PromptEnvy, "PromptEnvyInput": PromptEnvyInput,
                       "EnvyLoadAdapter": adapters.EnvyLoadAdapter,
                       "EnvyAdaptationLoader": adapters.EnvyAdaptationLoader,
                       "PromptEnvyApplyLoRAs": loras.ApplyLoRAs}
NODE_DISPLAY_NAME_MAPPINGS = {"EnvyThief": "Envy Thief", "EnvyGo": "Envy GO", "EnvyLoadImageURL": "Envy Load Image URL",
                              "EnvyImageTraits": "Envy Image Traits", "EnvyIdentityEdit": "Envy Identity Edit",
                              "EnvyThiefWidget": "Envy Thief · Widget (legacy)", "EnvyThiefKSampler": "Envy Thief · KSampler (legacy)",
                              "EnvyThiefReceiver": "Envy Thief · Receiver", "EnvyThiefReadWidget": "Envy Thief · Widget",
                              "EnvyThiefReadKSampler": "Envy Thief · KSampler",
                              "EnvySeedRepeater": "Envy Seed Repeater", "EnvyInfo": "Envy Info", "EnvyTrigger": "Envy Trigger",
                              "EnvySeed": "Envy Seed", "PromptEnvySeedPreview": "PromptEnvy Preview (internal)",
                              "EnvyousClient": "Envyous Client", "PromptEnvy": "PromptEnvy", "PromptEnvyInput": "PromptEnvy Input",
                              "EnvyLoadAdapter": "Envy Load Adapter",
                              "EnvyAdaptationLoader": "Envy Adaptation Loader",
                              "PromptEnvyApplyLoRAs": "PromptEnvy Apply LoRAs"}

conditions.register(NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS)
NODE_CLASS_MAPPINGS.update(PromptEnvySaveImage=SaveImage, PromptEnvySweep=Sweep, PromptEnvyComparisonGrid=ComparisonGrid)
NODE_DISPLAY_NAME_MAPPINGS.update(PromptEnvySaveImage="PromptEnvy Save Image", PromptEnvySweep="PromptEnvy Sweep", PromptEnvyComparisonGrid="PromptEnvy Comparison Grid")

WEB_DIRECTORY = "./web"

try:
    from server import PromptServer
except ModuleNotFoundError as exc:
    if exc.name != "server":
        raise
else:
    import folder_paths

    from .api import reboot, routes
    from .shared.user_files import migrate, settings_middleware

    server = PromptServer.instance
    reboot.register(server.routes)
    migrate()
    server.app.middlewares.append(script_settings.middleware(server.user_manager))
    server.app.middlewares.append(settings_middleware(server.user_manager))
    loras.register_paths(folder_paths)
    server.add_on_prompt_handler(lambda data: prepare_queue(data, server.send_sync))

    def free_local_model(data):
        from .ai.native_ai import release
        release()
        return data

    server.add_on_prompt_handler(free_local_model)
    routes.register(server)
