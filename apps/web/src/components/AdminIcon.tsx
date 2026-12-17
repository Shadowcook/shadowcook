import type { JSX } from 'react';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
  faRotateLeft,
  faRotateRight,
  faArrowDown,
  faArrowUp,
  faBars,
  faBan,
  faEnvelope,
  faUnlock,
  faChevronDown,
  faChevronLeft,
  faChevronRight,
  faCodeMerge,
  faCopy,
  faFloppyDisk,
  faGripVertical,
  faKey,
  faPause,
  faPen,
  faPlay,
  faPlus,
  faShareNodes,
  faStar,
  faTags,
  faTrashCan,
  faUsers,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

type IconName =
  | 'add'
  | 'aliases'
  | 'block'
  | 'emailRecovery'
  | 'unblock'
  | 'close'
  | 'categoryCollapsed'
  | 'categoryExpanded'
  | 'copy'
  | 'consolidate'
  | 'delete'
  | 'default'
  | 'disable'
  | 'edit'
  | 'enable'
  | 'expand'
  | 'grip'
  | 'moveDown'
  | 'moveUp'
  | 'menu'
  | 'next'
  | 'previous'
  | 'roles'
  | 'cancelReset'
  | 'forceReset'
  | 'resetPassword'
  | 'save'
  | 'share';

const iconByName: Readonly<Record<IconName, IconDefinition>> = {
  add: faPlus,
  aliases: faTags,
  block: faBan,
  emailRecovery: faEnvelope,
  unblock: faUnlock,
  close: faXmark,
  categoryCollapsed: faChevronRight,
  categoryExpanded: faChevronDown,
  copy: faCopy,
  consolidate: faCodeMerge,
  default: faStar,
  delete: faTrashCan,
  disable: faPause,
  edit: faPen,
  enable: faPlay,
  expand: faChevronDown,
  grip: faGripVertical,
  moveDown: faArrowDown,
  moveUp: faArrowUp,
  menu: faBars,
  next: faChevronRight,
  previous: faChevronLeft,
  cancelReset: faRotateRight,
  forceReset: faRotateLeft,
  resetPassword: faKey,
  roles: faUsers,
  save: faFloppyDisk,
  share: faShareNodes,
};

export default function AdminIcon({ name }: { name: IconName }): JSX.Element {
  return (
    <FontAwesomeIcon
      aria-hidden="true"
      className={name === 'edit' ? 'admin-icon admin-icon--edit' : 'admin-icon'}
      icon={iconByName[name]}
    />
  );
}
