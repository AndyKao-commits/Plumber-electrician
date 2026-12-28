-- Candidate only: bounded, owner-only business export. No credentials, arbitrary
-- query parameters, signed URLs, external I/O or persistent export staging.
CREATE FUNCTION workspace_private.candidate_team_export_snapshot(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE spec record; v_sql text; v_count bigint; v_bytes bigint; v_total bigint:=0;
 v_rows jsonb; v_records jsonb:='{}'; v_counts jsonb:='{}';
BEGIN
 -- Static projections: new tables/columns are never automatically exposed.
 FOR spec IN SELECT * FROM (VALUES
  ('audit_logs','public','audit_logs','organization_id','"id","organization_id","action","actor_id","actor_name","target_type","target_id","result","created_at"'),
  ('org_role_groups','public','org_role_groups','organization_id','"id","organization_id","name","template","finance_authorized","permissions","created_at","created_by"'),
  ('org_spend_settings','public','org_spend_settings','organization_id','"organization_id","report_review_threshold_ntd","updated_at","updated_by"'),
  ('organizations','public','organizations','id','"id","name","timezone","created_at"'),
  ('profiles','public','profiles','organization_id','"id","organization_id","name","role","pay_type","finance_authorized","created_at","nickname","job_title","hired_at","account_status","role_group_name","access_template","role_group_id","features","permission_overrides"'),
  ('site_defects','public','site_defects','organization_id','"id","organization_id","site_id","reported_by","title","detail","severity","status","fixed_at","fixed_by","fixed_note","reinspected_at","reinspected_by","reinspect_note","closed_at","closed_by","created_at"'),
  ('site_members','public','site_members','organization_id','"organization_id","site_id","user_id","created_at","created_by"'),
  ('sites','public','sites','organization_id','"id","organization_id","name","kind","status","address","customer_name","notes","warranty_until","version","created_at","updated_at","created_by","updated_by"'),
  ('construction_reports','public','construction_reports','organization_id','"id","organization_id","site_id","author_id","body","photo_upload_id","created_at"'),
  ('daily_log_versions','public','daily_log_versions','organization_id','"id","daily_log_id","organization_id","version","body","summary","created_at","created_by"'),
  ('daily_logs','public','daily_logs','organization_id','"id","organization_id","site_id","log_date","status","body","summary","current_version","published_at","published_by","updated_at","created_at"'),
  ('photo_uploads','public','photo_uploads','organization_id','"id","organization_id","uploaded_by","site_id","storage_path","content_type","byte_size","source","status","note","created_at","batch_id","photo_type","deletion_requested_at","deletion_requested_by"'),
  ('temporary_locations','public','temporary_locations','organization_id','"id","organization_id","name","normalized_name","is_active","merged_into_site_id","created_by","created_at","updated_at"'),
  ('attendance','public','attendance','organization_id','"id","organization_id","user_id","status","clock_in_at","clock_out_at","site_id","job_type","latitude","longitude","note","created_at"'),
  ('attendance_corrections','public','attendance_corrections','organization_id','"id","organization_id","user_id","attendance_id","proposed_clock_in_at","proposed_clock_out_at","proposed_site_id","reason","status","original_clock_in_at","original_clock_out_at","original_site_id","effective_clock_in_at","effective_clock_out_at","effective_site_id","reviewed_by","reviewed_at","review_note","created_at","client_operation_id"'),
  ('location_checkins','public','location_checkins','organization_id','"id","organization_id","user_id","recorded_at","source","site_id","label","address","latitude","longitude","note","attendance_id","created_at"'),
  ('advance_applications','public','advance_applications','organization_id','"id","organization_id","advance_id","billing_document_id","amount","created_at","created_by"'),
  ('case_operating_costs','public','case_operating_costs','organization_id','"id","organization_id","quotation_id","kind","description","amount","status","warranty_free","confirmed_at","created_at","created_by"'),
  ('cash_receipt_reports','public','cash_receipt_reports','organization_id','"id","organization_id","site_id","site_name","amount","source_note","proof_photo_path","status","reported_by","reported_by_name","reported_at","confirmed_by","confirmed_at","confirm_note","location_text","quotation_id","received_on","site_sequence_no","temporary_location_id"'),
  ('customer_advances','public','customer_advances','organization_id','"id","organization_id","quotation_id","advance_number","amount","remaining_amount","status","received_at","notes","created_at","created_by"'),
  ('customer_credit_notes','public','customer_credit_notes','organization_id','"id","organization_id","quotation_id","billing_document_id","credit_number","amount","reason","status","issued_at","created_at","created_by"'),
  ('customer_payments','public','customer_payments','organization_id','"id","organization_id","quotation_id","payment_number","amount","method","status","received_at","notes","created_at","created_by"'),
  ('customer_refunds','public','customer_refunds','organization_id','"id","organization_id","quotation_id","payment_id","refund_number","amount","method","status","reason","refunded_at","created_at","created_by"'),
  ('employee_advances','public','employee_advances','organization_id','"id","organization_id","employee_id","employee_name","site_id","site_name","location_text","item","amount","note","receipt_photo_path","status","reported_at","settled_at","settled_by","expense_report_id","created_at","temporary_location_id"'),
  ('expense_categories','public','expense_categories','organization_id','"id","organization_id","name","icon","sort_order","is_active","created_by","created_at","updated_at"'),
  ('expense_reports','public','expense_reports','organization_id','"id","organization_id","site_id","site_name","item","amount","note","receipt_photo_path","status","reported_by","reported_by_name","reported_at","reviewed_by","reviewed_at","review_note","location_text","expense_category_id","spent_on","temporary_location_id"'),
  ('payment_allocations','public','payment_allocations','organization_id','"id","organization_id","payment_id","billing_document_id","amount","created_at","created_by"'),
  ('receipt_payment_links','public','receipt_payment_links','organization_id','"receipt_id","payment_id","organization_id","linked_by","linked_at"'),
  ('quotation_items','public','quotation_items','organization_id','"id","organization_id","quotation_id","line_no","kind","description","qty","unit","unit_price","amount","created_at","updated_at"'),
  ('quotation_versions','public','quotation_versions','organization_id','"id","organization_id","quotation_id","version_no","quote_number","snapshot","exported_at","exported_by","export_format","deleted_at","deleted_by","delete_reason"'),
  ('quotations','public','quotations','organization_id','"id","organization_id","project_id","title","status","tax_mode","tax_rate","amount_before_tax","tax_amount","amount_after_tax","frozen","created_at","published_at","created_by","quote_number","workflow_status","customer_name","site_address","discount","notes","payment_terms","valid_until","current_version","updated_at","last_exported_at","deleted_at","deleted_by","delete_reason","customer_phone","construction_notes"'),
  ('billing_document_items','public','billing_document_items','organization_id','"id","organization_id","billing_document_id","line_no","description","qty","unit","unit_price","amount","created_at"'),
  ('billing_documents','public','billing_documents','organization_id','"id","organization_id","quotation_id","milestone_id","document_number","title","status","tax_mode","tax_rate","amount_before_tax","tax_amount","amount_after_tax","notes","snapshot","issued_at","issued_by","created_at","updated_at","created_by","voided_at","voided_by"'),
  ('billing_milestones','public','billing_milestones','organization_id','"id","organization_id","quotation_id","code","title","sequence","planned_amount","status","created_at","updated_at","created_by"'),
  ('change_order_items','public','change_order_items','organization_id','"id","organization_id","change_order_id","line_no","kind","description","qty","unit","unit_price","amount","created_at","updated_at"'),
  ('change_orders','public','change_orders','organization_id','"id","organization_id","quotation_id","change_number","kind","title","status","tax_mode","tax_rate","amount_before_tax","discount","tax_amount","amount_after_tax","notes","accepted_at","accepted_by","created_at","updated_at","created_by"'),
  ('employee_pay_settings','public','employee_pay_settings','organization_id','"id","organization_id","user_id","pay_type","base_amount","effective_from","note","updated_by","created_at","updated_at"'),
  ('salary_entries','public','salary_entries','organization_id','"id","organization_id","user_id","user_name","period_year","period_month","entry_date","category","amount","title","note","site_id","site_name","status","created_by","confirmed_by","confirmed_at","paid_by","paid_at","cancelled_by","cancelled_at","cancel_reason","created_at","updated_at","source","attendance_date","day_fraction"'),
  ('salary_entry_corrections','public','salary_entry_corrections','organization_id','"id","organization_id","salary_entry_id","before_json","after_json","reason","corrected_by","created_at"'),
  ('salary_payments','public','salary_payments','organization_id','"id","organization_id","employee_id","employee_name","settlement_year","settlement_month","amount","paid_on","note","created_by","created_at"'),
  ('salary_statements','public','salary_statements','organization_id','"id","organization_id","employee_id","period_year","period_month","version","employee_name","entries","payments","status","confirmed_by","confirmed_at","released_by","released_at"'),
  ('notices','public','notices','organization_id','"id","organization_id","user_id","kind","title","detail","status","unread","created_at"'),
  ('org_announcement_dismissals','public','org_announcement_dismissals','organization_id','"announcement_id","organization_id","user_id","dismissed_at"'),
  ('org_announcements','public','org_announcements','organization_id','"id","organization_id","title","body","published_at","published_by","withdrawn_at"'),
  ('r2_media_objects','r2_private','media_objects','organization_id','id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state,created_at,updated_at')
 ) AS t(export_key,schema_name,table_name,scope_column,projection) LOOP
  v_sql:=format('SELECT %s FROM %I.%I WHERE %I=$1 LIMIT 10001',
   spec.projection,spec.schema_name,spec.table_name,spec.scope_column);
  -- Check size before aggregation, within the same stable MVCC snapshot.
  EXECUTE 'SELECT count(*),coalesce(sum(octet_length(to_jsonb(q)::text)),0) FROM ('||v_sql||') q'
   INTO v_count,v_bytes USING p_org;
  v_total:=v_total+v_bytes+v_count*2+256;
  IF v_count>10000 OR v_total>8000000 THEN
   RAISE EXCEPTION 'team export exceeds safe limit' USING ERRCODE='54000';
  END IF;
  EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(q)),''[]''::jsonb) FROM ('||v_sql||') q'
   INTO v_rows USING p_org;
  v_records:=v_records||jsonb_build_object(spec.export_key,v_rows);
  v_counts:=v_counts||jsonb_build_object(spec.export_key,v_count);
 END LOOP;
 RETURN jsonb_build_object('format','eg-team-records-v1','organization_id',p_org,
  'exported_at',statement_timestamp(),'attachments_included',false,'records',v_records,'counts',v_counts);
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_team_export_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.candidate_export_team_records(p_organization uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_account uuid:=auth.uid(); v_actor uuid; v_owner public.profiles%ROWTYPE; v_export jsonb;
BEGIN
 IF v_account IS NULL OR p_organization IS NULL THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=v_account FOR UPDATE;
 v_actor:=workspace_private.candidate_current_profile();
 SELECT p.* INTO v_owner FROM public.profiles p
 JOIN public.organization_memberships m ON m.user_id=v_account AND m.organization_id=p.organization_id
 WHERE p.id=v_actor AND p.organization_id=p_organization AND p.role::text IN ('boss','owner')
  AND p.account_status='active' AND NOT p.must_change_password AND m.relationship='owner'
 FOR UPDATE OF p,m;
 IF NOT FOUND OR workspace_private.candidate_current_profile() IS DISTINCT FROM v_owner.id THEN
  RAISE EXCEPTION 'owner required' USING ERRCODE='42501';
 END IF;
 v_export:=workspace_private.candidate_team_export_snapshot(v_owner.organization_id);
 IF octet_length(v_export::text)>8000000 THEN RAISE EXCEPTION 'team export exceeds safe limit' USING ERRCODE='54000'; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
 VALUES(v_owner.organization_id,v_owner.id,v_owner.name,'workspace.export','organization',v_owner.organization_id::text,'ok');
 RETURN v_export::text;
END $$;
REVOKE ALL ON FUNCTION public.candidate_export_team_records(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_export_team_records(uuid) TO authenticated;
