export type Field = {
  name: string;
  label: string;
  kind: string;
  nullable: boolean;
  required: boolean;
};
export const fields: Record<string, Field[]> = {
  experience: [
    {
      name: 'employer',
      label: 'Employer',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'title',
      label: 'Title',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'startDate',
      label: 'Start month (YYYY-MM)',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'endDate',
      label: 'End month (YYYY-MM; blank if current)',
      kind: 'text',
      nullable: true,
      required: false,
    },
    {
      name: 'responsibilities',
      label: 'Responsibilities',
      kind: 'textarea',
      nullable: false,
      required: false,
    },
  ],
  accomplishments: [
    {
      name: 'workExperienceId',
      label: 'Work experience',
      kind: 'parent',
      nullable: false,
      required: true,
    },
    {
      name: 'title',
      label: 'Title',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'context',
      label: 'Context',
      kind: 'textarea',
      nullable: false,
      required: false,
    },
    {
      name: 'contribution',
      label: 'Contribution',
      kind: 'textarea',
      nullable: false,
      required: true,
    },
    {
      name: 'outcome',
      label: 'Outcome',
      kind: 'textarea',
      nullable: false,
      required: false,
    },
    {
      name: 'technologies',
      label: 'Technologies',
      kind: 'list',
      nullable: false,
      required: false,
    },
  ],
  education: [
    {
      name: 'institution',
      label: 'Institution',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'degree',
      label: 'Degree',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'fieldOfStudy',
      label: 'Field of study',
      kind: 'text',
      nullable: false,
      required: false,
    },
    {
      name: 'startDate',
      label: 'Start month (YYYY-MM)',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'endDate',
      label: 'End month (YYYY-MM; blank if current)',
      kind: 'text',
      nullable: true,
      required: false,
    },
  ],
  projects: [
    {
      name: 'name',
      label: 'Name',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'description',
      label: 'Description',
      kind: 'textarea',
      nullable: false,
      required: false,
    },
    {
      name: 'contribution',
      label: 'Contribution',
      kind: 'textarea',
      nullable: false,
      required: true,
    },
    {
      name: 'technologies',
      label: 'Technologies',
      kind: 'list',
      nullable: false,
      required: false,
    },
    {
      name: 'url',
      label: 'Url',
      kind: 'text',
      nullable: true,
      required: false,
    },
  ],
  certifications: [
    {
      name: 'name',
      label: 'Name',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'issuer',
      label: 'Issuer',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'issuedDate',
      label: 'Issue month (YYYY-MM)',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'expirationDate',
      label: 'Expiration month (YYYY-MM)',
      kind: 'text',
      nullable: true,
      required: false,
    },
  ],
  resumes: [
    {
      name: 'name',
      label: 'Name',
      kind: 'text',
      nullable: false,
      required: true,
    },
    {
      name: 'targetRole',
      label: 'Target role',
      kind: 'text',
      nullable: false,
      required: false,
    },
    {
      name: 'summary',
      label: 'Summary',
      kind: 'textarea',
      nullable: false,
      required: false,
    },
    {
      name: 'content',
      label: 'Master resume text (Markdown or plain text)',
      kind: 'textarea',
      nullable: false,
      required: true,
    },
  ],
};
