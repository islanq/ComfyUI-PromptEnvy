"""Register PromptEnvy's nodes, server routes and queue handlers with ComfyUI."""
from . import adapters, conditions, loras, script_settings
from .comparison import ComparisonGrid, Sweep
from .director import EnvyousClient
from .generation_info import EnvyInfo
from .identity_edit import EnvyIdentityEdit
from .image_traits import EnvyImageTraits
from .image_url import EnvyLoadImageURL
from .inputs import PromptEnvyInput
from .png_metadata import SaveImage
from .prompt_node import PromptEnvy, SeedPreview
from .prompt_queue import prepare_queue
from .seeds import EnvySeed, EnvySeedRepeater
from .thief import EnvyThief, ThiefKSampler, ThiefReadKSampler, ThiefReadWidget, ThiefReceiver, ThiefWidget
from .triggers import EnvyGo, EnvyTrigger, EnvyTriggerOutput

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
                              "EnvySeedRepeater": "EnvySeed Repeater", "EnvyInfo": "EnvyInfo",
                              "EnvySeed": "EnvySeed", "PromptEnvySeedPreview": "PromptEnvy Preview (internal)",
                              "EnvyousClient": "Envyous Client", "PromptEnvy": "PromptEnvy", "PromptEnvyInput": "PromptEnvy Input",
                              "EnvyLoadAdapter": "EnvyLoad Adapter",
                              "EnvyAdaptationLoader": "EnvyAdaptation - Loader",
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

    from . import reboot, routes
    from .user_files import migrate, settings_middleware

    server = PromptServer.instance
    reboot.register(server.routes)
    migrate()
    server.app.middlewares.append(script_settings.middleware(server.user_manager))
    server.app.middlewares.append(settings_middleware(server.user_manager))
    loras.register_paths(folder_paths)
    server.add_on_prompt_handler(lambda data: prepare_queue(data, server.send_sync))

    def free_local_model(data):
        from .native_ai import release
        release()
        return data

    server.add_on_prompt_handler(free_local_model)
    routes.register(server)
