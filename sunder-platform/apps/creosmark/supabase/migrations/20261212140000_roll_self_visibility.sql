-- D03: Self rolls must not be readable by another campaign participant.
-- Preserve the existing campaign membership, author and public roll conditions.
BEGIN;
ALTER POLICY "campaign members can read roll events by visibility"
ON public.roll_events
USING (
    EXISTS (
        SELECT 1 FROM public.campaign_members cm
        WHERE cm.campaign_id = roll_events.campaign_id
          AND cm.user_id = (SELECT auth.uid())
    )
    AND (
        visibility = 'everyone'
        OR author_user_id = (SELECT auth.uid())
        OR (
            visibility = 'gm'
            AND EXISTS (
                SELECT 1 FROM public.campaign_members gm
                WHERE gm.campaign_id = roll_events.campaign_id
                  AND gm.user_id = (SELECT auth.uid())
                  AND gm.role = 'gm'
            )
        )
    )
);
COMMIT;
