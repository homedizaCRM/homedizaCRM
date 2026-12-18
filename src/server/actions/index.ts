/**
 * Registry barrel: imports every server-action module so each defineAction() registers itself.
 * The isolation test fails if a server-action file is missing here.
 */
import "./account";
import "./members";
import "./roles";
import "./search";
import "./settings";
import "./teams";
