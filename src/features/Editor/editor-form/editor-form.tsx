import React, { useEffect, useMemo } from "react";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  useForm,
  Control,
  UseFormRegister,
  FieldValues,
  UseFormSetValue,
  UseFormGetValues,
  useWatch,
  UseFormTrigger,
} from "react-hook-form";
import { JSONSchemaProperties } from "@/lib/JSONSchemaToZod";
import { useAppSelectorWithParams } from "@/hooks/hooks";
import {
  createEditorFormData,
  getFormState,
  updateEditorFormData,
} from "@/API/editor-api/editor-api";
import { selectFileContent } from "@/API/editor-api/editor-api.selectors";
import { selectSchemaByFileId } from "@/API/project-api/project-api.selectors";
import { Button } from "@/components/ui/button";
import { getDefaultValues, getSchemaObject, getZodSchema } from "../utilities";
import { EditorFormLayout } from "./layout/editor-form-layout";
import RenderFormField from "./render-form-field";
import { FieldBlameProvider } from "./field-blame";

type EditorFormProps = {
  editorIdx: number;
  fileId: string;
};

const EditorForm = React.memo(function EditorForm(props: EditorFormProps) {
  const editedFileContent = useAppSelectorWithParams(selectFileContent, {
    editorIdx: props.editorIdx,
    fileId: props.fileId,
  });

  const yamlSchema = useAppSelectorWithParams(selectSchemaByFileId, {
    fileId: props.fileId,
  });

  const schemaObject = useMemo(() => getSchemaObject(yamlSchema), [yamlSchema]);
  const zodSchema = useMemo(
    () => (schemaObject ? getZodSchema(schemaObject) : z.object({})),
    [schemaObject]
  );
  const defaultValues = useMemo(() => {
    if (!schemaObject) return {};
    const data = getFormState(props.fileId);
    return data
      ? data
      : getDefaultValues(schemaObject, editedFileContent as string);
  }, [schemaObject, editedFileContent, props.fileId]);

  useEffect(() => {
    createEditorFormData(props.fileId, defaultValues);
  }, [props.fileId, defaultValues]);

  // react-hook-form reads defaultValues only at mount, and some fields snapshot
  // their value at mount (TagField, ComboboxField), so `form.reset()` can't
  // refresh them. External writes to editorForms (SOURCE->FORM sync, undo/redo)
  // instead remount this component via a `formSync`-derived key in
  // EditorFormPanels. Bumped only on external writes, so typing isn't interrupted.
  const form = useForm<z.infer<typeof zodSchema>>({
    resolver: zodResolver(zodSchema),
    defaultValues: defaultValues,
    mode: "onBlur",
  });

  function onSubmit() {
    //createEditorFormData(props.fileId, values);
  }

  //console.log("rendering editor form", zodSchema._def);

  if (!schemaObject) {
    return (
      <div className="p-4 text-sm text-destructive">
        <p className="font-medium">Form could not be rendered.</p>
        <p className="mt-1 text-muted-foreground">
          The file schema is invalid or could not be parsed. See the Error panel for details.
        </p>
      </div>
    );
  }

  return (
    <FieldBlameProvider fileId={props.fileId} content={editedFileContent}>
      <EditorFormLayout>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-2 p-1">
          {schemaObject.properties && (
            <ReanderSections
              properties={schemaObject.properties}
              control={form.control}
              register={form.register}
              setValue={form.setValue}
              getValues={form.getValues}
              fileId={props.fileId}
            />
          )}
        </form>
      </EditorFormLayout>
      {/* <ShowState
        control={form.control}
        fileId={props.fileId}
        trigger={form.trigger}
      /> */}
    </FieldBlameProvider>
  );
});

const ReanderSections = React.memo(function RenderSections({
  properties,
  control,
  register,
  setValue,
  getValues,
  fileId,
}: {
  properties: JSONSchemaProperties;
  control: Control;
  register: UseFormRegister<FieldValues>;
  setValue: UseFormSetValue<FieldValues>;
  getValues: UseFormGetValues<FieldValues>;
  fileId: string;
}) {
  return (
    <>
      {Object.entries(properties).map(([fieldName, fieldContent]) => (
        <div key={fieldName} data-form-section={fieldName}>
          <RenderFormField
            zodKey={fieldName}
            schemaField={fieldContent}
            control={control}
            register={register}
            setValue={setValue}
            getValues={getValues}
            fileId={fileId}
          />
        </div>
      ))}
    </>
  );
});

EditorForm.displayName = "EditorForm";
export default EditorForm;

export function ShowState({
  control,
  fileId,
  trigger,
}: {
  control: Control;
  fileId: string;
  trigger: UseFormTrigger<FieldValues>;
}) {
  const formData = useWatch({ control: control });
  return (
    <div className="flex-1">
      <Button onClick={() => updateEditorFormData(fileId, formData)}>
        save
      </Button>
      <Button
        onClick={() => {
          trigger();
        }}
      >
        validate
      </Button>
      <div className="mt-8 p-4 border rounded">
        <h3 className="text-sm font-medium mb-2">Form State (Debug)</h3>
        <pre className="text-sm overflow-auto">
          {JSON.stringify(formData, null, 2)}
        </pre>
      </div>
      <div className="mt-8 p-4 border rounded">
        <h3 className="text-sm font-medium mb-2">Errors</h3>
        <pre className="text-sm overflow-auto">
          {/* {JSON.stringify(errors, null, 2)} */}
        </pre>
      </div>
    </div>
  );
}
