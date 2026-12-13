import {supabase} from "../../lib/supabase/client.ts";
import {createScopedEditorOperations} from "../../lib/supabase/scoped-editor-operations.ts";
export const supabaseScopedEditor=createScopedEditorOperations(supabase);
