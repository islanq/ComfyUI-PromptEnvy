"""Nodes that queue only the branch connected to them."""


class EnvyTrigger:
    CATEGORY = "PromptEnvy"
    RETURN_TYPES = ()
    FUNCTION = "consume"
    DESCRIPTION = "Connect any output and queue only its upstream branch. Blank IDs use the node number."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"source": ("*", {"forceInput": True}),
                             "trigger_id": ("STRING", {"default": ""})}}

    @classmethod
    def VALIDATE_INPUTS(cls, input_types):
        return True  # Accept any connected socket type.

    def consume(self, source, trigger_id=""):
        return ()


class EnvyGo(EnvyTrigger):
    DESCRIPTION = "Connect an output and press GO to queue its branch."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"source": ("*", {"forceInput": True})}}


class EnvyTriggerOutput(EnvyTrigger):
    # Only the explicitly submitted branch gets an execution target.
    CATEGORY = "_promptenvy"
    OUTPUT_NODE = True
    DEPRECATED = True
